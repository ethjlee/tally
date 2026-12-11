import {
  MAX_PASSWORD_LENGTH,
  MAX_USERNAME_LENGTH,
  MIN_PASSWORD_LENGTH,
  MIN_USERNAME_LENGTH,
  USERNAME_PATTERN
} from "./credentials";
import { betterAuth } from "better-auth";
import { username } from "better-auth/plugins";
import { getPool } from "./db";
import { authOrigin, requireStrongSecret } from "./env";

const DAY_SECONDS = 60 * 60 * 24;
// Sign-in attempts per IP each minute; other auth endpoints allow 60.
const SIGN_IN_ATTEMPTS_PER_MINUTE = 5;

function createTallyAuth(allowSignUp: boolean) {
  const origin = authOrigin();
  const production = process.env.NODE_ENV === "production";

  return betterAuth({
    appName: "Tally",
    database: getPool(),
    baseURL: origin,
    secret: requireStrongSecret("BETTER_AUTH_SECRET"),
    trustedOrigins: [origin],
    emailAndPassword: {
      enabled: true,
      disableSignUp: !allowSignUp,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: MAX_PASSWORD_LENGTH,
      revokeSessionsOnPasswordReset: true
    },
    session: {
      expiresIn: 30 * DAY_SECONDS,
      updateAge: DAY_SECONDS
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 60,
      customRules: {
        "/sign-in/username": { window: 60, max: SIGN_IN_ATTEMPTS_PER_MINUTE },
        "/sign-in/email": { window: 60, max: SIGN_IN_ATTEMPTS_PER_MINUTE }
      }
    },
    advanced: {
      useSecureCookies: production,
      disableCSRFCheck: false,
      disableOriginCheck: false,
      cookiePrefix: "tally",
      defaultCookieAttributes: {
        httpOnly: true,
        secure: production,
        sameSite: "strict",
        path: "/"
      }
    },
    plugins: [
      username({
        minUsernameLength: MIN_USERNAME_LENGTH,
        maxUsernameLength: MAX_USERNAME_LENGTH,
        usernameValidator: (value) => USERNAME_PATTERN.test(value)
      })
    ]
  });
}

type TallyAuth = ReturnType<typeof createTallyAuth>;
let ownerAuth: TallyAuth | undefined;
let bootstrapAuth: TallyAuth | undefined;

export function getAuth(): TallyAuth {
  return ownerAuth ??= createTallyAuth(false);
}

/** Used only by the token-protected, one-time owner bootstrap endpoint. */
export function getSetupAuth(): TallyAuth {
  return bootstrapAuth ??= createTallyAuth(true);
}
