import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  MIN_SETUP_TOKEN_LENGTH,
  setupTokensMatch
} from "../lib/credentials";
import { stdin, stdout } from "node:process";
import { config } from "dotenv";
import { getPool } from "../lib/db";
import { hashPassword } from "better-auth/crypto";

config({ path: ".env.local", override: false, quiet: true });

// Longer input is ignored rather than buffered; no valid answer is this long.
const MAX_PROMPT_LENGTH = 512;

function hiddenPrompt(label: string): Promise<string> {
  if (!stdin.isTTY || typeof stdin.setRawMode !== "function") {
    throw new Error("Password recovery must run in an interactive terminal.");
  }
  stdout.write(label);
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding("utf8");

  return new Promise((resolve, reject) => {
    let value = "";
    const cleanup = () => {
      stdin.off("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write("\n");
    };
    const onData = (chunk: string) => {
      for (const character of chunk) {
        if (character === "\u0003") {
          cleanup();
          reject(new Error("Recovery cancelled."));
          return;
        }
        if (character === "\r" || character === "\n") {
          cleanup();
          resolve(value);
          return;
        }
        if (character === "\u007f" || character === "\b") {
          value = value.slice(0, -1);
        } else if (value.length < MAX_PROMPT_LENGTH) {
          value += character;
        }
      }
    };
    stdin.on("data", onData);
  });
}

async function main() {
  const expectedToken = process.env.TALLY_SETUP_TOKEN?.trim();
  if (!expectedToken || Buffer.byteLength(expectedToken, "utf8") < MIN_SETUP_TOKEN_LENGTH) {
    throw new Error("TALLY_SETUP_TOKEN is missing or too short in .env.local.");
  }

  const token = await hiddenPrompt("Current TALLY_SETUP_TOKEN: ");
  if (!setupTokensMatch(token, expectedToken)) {
    throw new Error("Setup token did not match.");
  }

  const password = await hiddenPrompt(`New owner password (${MIN_PASSWORD_LENGTH}–${MAX_PASSWORD_LENGTH} characters): `);
  const confirmation = await hiddenPrompt("Confirm new owner password: ");
  if (password !== confirmation) throw new Error("Passwords did not match.");
  if (password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
    throw new Error(`Password must contain ${MIN_PASSWORD_LENGTH}–${MAX_PASSWORD_LENGTH} characters.`);
  }

  const pool = getPool();
  try {
    const users = await pool.query<{ id: string; username: string | null }>(
      `SELECT id, username FROM "user" ORDER BY "createdAt" LIMIT 2`
    );
    if (users.rowCount !== 1) {
      throw new Error("Recovery requires exactly one owner account.");
    }
    const [owner] = users.rows;

    const passwordHash = await hashPassword(password);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const update = await client.query(
        `UPDATE "account"
            SET password = $1, "updatedAt" = NOW()
          WHERE "userId" = $2 AND "providerId" = 'credential'`,
        [passwordHash, owner.id]
      );
      if (update.rowCount !== 1) {
        throw new Error("The owner credential record was not found.");
      }
      await client.query(`DELETE FROM "session" WHERE "userId" = $1`, [owner.id]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    console.log(`Password reset for ${owner.username || "the owner"}; all sessions were revoked.`);
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Password recovery failed.");
  process.exitCode = 1;
});
