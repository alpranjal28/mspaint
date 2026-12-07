import jwt from "jsonwebtoken";
import bcrypt from "bcrypt";
import { randomBytes } from "node:crypto";

// Both servers must use the same secret. There is deliberately no fallback:
// a guessable secret lets anyone mint a token for any account.
const MIN_SECRET_LENGTH = 32;
function loadSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < MIN_SECRET_LENGTH) {
    throw new Error(
      `JWT_SECRET must be set to a random string of at least ${MIN_SECRET_LENGTH} ` +
        "characters (e.g. `openssl rand -base64 48`), the same value for " +
        "http-backend and ws-backend. For local dev, `pnpm dev:local` creates one."
    );
  }
  return secret;
}
const JWT_SECRET = loadSecret();
const ALGORITHM = "HS256";

// Every token says what it is for, and each check accepts only its own kind:
// a refresh token (long-lived, cookie-only) never works as an access token.
type TokenKind = "access" | "refresh";
export interface TokenClaims extends jwt.JwtPayload {
  userId: string;
  typ: TokenKind;
}

export function issueAccessToken(userId: string, email: string) {
  return jwt.sign({ userId, email, typ: "access" }, JWT_SECRET, {
    algorithm: ALGORITHM,
    expiresIn: "3d",
  });
}
export function issueRefreshToken(userId: string, name: string) {
  return jwt.sign({ userId, name, typ: "refresh" }, JWT_SECRET, {
    algorithm: ALGORITHM,
    expiresIn: "7d",
  });
}

function verifyKind(token: string, kind: TokenKind): TokenClaims {
  let decoded: string | jwt.JwtPayload;
  try {
    decoded = jwt.verify(token, JWT_SECRET, { algorithms: [ALGORITHM] });
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) throw new Error("TOKEN_EXPIRED");
    if (error instanceof jwt.JsonWebTokenError) throw new Error("TOKEN_INVALID");
    throw error;
  }
  if (
    typeof decoded === "string" ||
    decoded.typ !== kind ||
    typeof decoded.userId !== "string"
  ) {
    throw new Error("TOKEN_INVALID");
  }
  return decoded as TokenClaims;
}

/** For API requests and WebSocket connections. Throws TOKEN_EXPIRED / TOKEN_INVALID. */
export function verifyAccessToken(token: string): TokenClaims {
  return verifyKind(token, "access");
}

/** For /refresh-token only. Throws TOKEN_EXPIRED / TOKEN_INVALID. */
export function verifyRefreshToken(token: string): TokenClaims {
  return verifyKind(token, "refresh");
}

/** The user id of a valid access token, or null. */
export function verifiedUser(token: string): string | null {
  try {
    return verifyAccessToken(token).userId;
  } catch {
    return null;
  }
}

// Passwords. Async on purpose: the sync versions block the event loop for
// ~50-100ms each, so a burst of sign-ins would stall every other request.
const BCRYPT_COST = 10;

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_COST);
}

export function checkPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

// A real hash of a random password, compared against when an email has no
// account, so "no such user" takes as long as "wrong password".
let dummyHash: Promise<string> | undefined;
export function burnPasswordCheck(password: string): Promise<boolean> {
  dummyHash ??= bcrypt.hash(randomBytes(16).toString("hex"), BCRYPT_COST);
  return dummyHash.then((h) => bcrypt.compare(password, h)).then(() => false);
}
