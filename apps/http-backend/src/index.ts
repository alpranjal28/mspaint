import express from "express";
import cookieParser from "cookie-parser";
import cors from "cors";
import { limits } from "./limits.js";
import { perIpLimit, trustProxySetting } from "./rateLimit.js";
import { startPurge } from "./purge.js";
import { auth } from "./routes/auth.js";
import { comments } from "./routes/comments.js";
import { images } from "./routes/images.js";
import { members } from "./routes/members.js";
import { rooms } from "./routes/rooms.js";

const app = express();
const port = process.env.PORT || 3030;
// Behind a reverse proxy, req.ip is the proxy's address unless Express is
// told how many hops to trust. Per-IP limits depend on it. See TRUST_PROXY.
app.set("trust proxy", trustProxySetting());

// The refresh token lives in an httpOnly cookie, so the browser must be allowed
// to send credentials cross-origin (web :3000 -> api :3030 in development).
// `origin: "*"` cannot be combined with credentials, so list the web origins.
const allowedOrigins = (process.env.CORS_ORIGINS ?? "http://localhost:3000,http://localhost:3100,https://draw.altherius.in")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

// CORS first, so a browser can read a 429; then the flood limit, before any
// real work (the body isn't even parsed yet).
app.use(cors({ origin: allowedOrigins, credentials: true }));
app.use(perIpLimit(limits.requestsIp));
app.use(express.json());
app.use(cookieParser());

app.get("/", (_req, res) => {
  res.send("Hello from http-backend!");
});

// Each router carries its own auth (middleware) and room checks (requireRoom).
// Order matters only for /room/join, which rooms registers before /room/:roomId.
app.use(auth);
app.use(rooms);
app.use(comments);
app.use(members);
app.use(images);

startPurge();

app.listen(Number(port), "0.0.0.0", () => {
  console.log(`http-backend listening on port ${port}`);
});
