/** Where the local stack runs (`pnpm dev:local`). Override with env vars. */
export const WEB_URL = process.env.E2E_WEB_URL ?? "http://localhost:3000";
export const API_URL = process.env.E2E_API_URL ?? "http://localhost:3030";
export const WS_URL = process.env.E2E_WS_URL ?? "ws://localhost:8080";

/** The dev Postgres container from packages/db-config/compose.yml. */
export const PG_CONTAINER = process.env.E2E_PG_CONTAINER ?? "mspaint-postgres";
export const PG_USER = process.env.E2E_PG_USER ?? "mspaint";
export const PG_DB = process.env.E2E_PG_DB ?? "mspaint";

/** Every test account uses this email domain; teardown deletes them all. */
export const TEST_EMAIL_DOMAIN = "e2e.mspaint.test";
