import { timingSafeEqual } from "node:crypto";

export const MIN_PASSWORD_LENGTH = 14;
export const MAX_PASSWORD_LENGTH = 128;
export const MIN_USERNAME_LENGTH = 3;
export const MAX_USERNAME_LENGTH = 30;
// HTML pattern attributes are implicitly anchored; the RegExp adds the anchors.
export const USERNAME_CHARACTERS = "[A-Za-z0-9_]+";
export const USERNAME_PATTERN = new RegExp(`^${USERNAME_CHARACTERS}$`);
export const MIN_SETUP_TOKEN_LENGTH = 32;
export const MAX_SETUP_TOKEN_LENGTH = 512;
export const MAX_EMAIL_LENGTH = 254;

export function setupTokensMatch(candidate: string, expected: string): boolean {
  const received = Buffer.from(candidate, "utf8");
  const configured = Buffer.from(expected, "utf8");
  return received.length === configured.length && timingSafeEqual(received, configured);
}
