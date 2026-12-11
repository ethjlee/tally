import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { logServerError } from "../lib/log";

const root = join(import.meta.dirname, "..");

// Port 1 refuses connections, so these runs can't reach a real database.
function migrateOnDeploy(environment: string) {
  return spawnSync(process.execPath, ["--import", "tsx", "scripts/migrate-on-deploy.mjs"], {
    cwd: root,
    encoding: "utf8",
    timeout: 60_000,
    env: {
      ...process.env,
      VERCEL_ENV: environment,
      DATABASE_URL: "postgresql://test:test@127.0.0.1:1/tally_test",
      BETTER_AUTH_URL: "https://tally.example",
      BETTER_AUTH_SECRET: randomBytes(48).toString("base64url")
    }
  });
}

test("every build runs the migration step", () => {
  const { scripts } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  assert.match(scripts.postbuild, /scripts\/migrate-on-deploy\.mjs/);
});

test("preview and local builds leave the database alone", () => {
  for (const environment of ["preview", "development", ""]) {
    const run = migrateOnDeploy(environment);
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /Skipping database migration/);
  }
});

test("a failed production migration fails the build", () => {
  const run = migrateOnDeploy("production");
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.match(run.stderr, /Database migration failed/);
});

test("server error logs name the cause without quoting ledger text", (context) => {
  const logged = context.mock.method(console, "error", () => {});
  const missingTable = Object.assign(new Error('relation "tally_state_operations" does not exist'), { code: "42P01" });
  logServerError("Cloud write failed:", missingTable);
  logServerError("Cloud read failed:", new SyntaxError('"private habit" is not valid JSON'));

  const [write, read] = logged.mock.calls.map(call => call.arguments.join(" "));
  assert.match(write, /42P01/);
  assert.match(write, /tally_state_operations/);
  assert.match(read, /SyntaxError/);
  assert.doesNotMatch(read, /private habit/);
});
