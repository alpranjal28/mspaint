const isProduction = process.env.NODE_ENV === "production";

// Baked in at build time. The production Docker build sets both from DOMAIN
// (deploy/docker-compose.yml); without them a production build falls back to
// the old hosted domain.
export const HTTP_BACKEND_URL =
  process.env.NEXT_PUBLIC_HTTP_BACKEND_URL ||
  (isProduction ? "https://draw.altherius.in/api" : "http://localhost:3030");

export const WS_BACKEND_URL =
  process.env.NEXT_PUBLIC_WS_BACKEND_URL ||
  (isProduction ? "wss://draw.altherius.in/ws" : "ws://localhost:8080");
