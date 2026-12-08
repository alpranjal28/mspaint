import { Router, type Router as ExpressRouter } from "express";
import {
  issueAccessToken,
  hashPassword,
  checkPassword,
  burnPasswordCheck,
  issueRefreshToken,
  verifyRefreshToken,
} from "@repo/backend-common/config";
import { CreateUserSchema, SignInSchema } from "@repo/common/zod-types";
import { prismaClient } from "@repo/db-config";
import { handle, parse } from "../http.js";
import { limits } from "../limits.js";
import { byIp, rateLimit, tooMany } from "../rateLimit.js";

/** Sign up, sign in, refresh and log out. */
export const auth: ExpressRouter = Router();

const refreshCookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: "lax" as const,
  maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
};

auth.post(
  "/signup",
  rateLimit(limits.signupIp, byIp, "sign-ups"),
  handle("Sign up", "Failed to sign up", async (req, res) => {
    const data = parse(CreateUserSchema, req.body, res);
    if (!data) return;

    const user = await prismaClient.user.findUnique({ where: { email: data.email } });
    if (user) {
      res.status(400).json({ message: "User already exists" });
      return;
    }

    try {
      const hashedPassword = await hashPassword(data.password);
      const createdUser = await prismaClient.user.create({
        data: {
          username: data.username,
          email: data.email,
          password: hashedPassword,
          photo: "https://cdn.pixabay.com/photo/2017/07/18/23/40/group-2517459_1280.png",
        },
      });
      const token = issueAccessToken(createdUser.id, createdUser.email);
      res.cookie("refreshToken", issueRefreshToken(createdUser.id, createdUser.username), refreshCookieOptions);
      res.json({ username: createdUser.username, token });
    } catch {
      // Two sign-ups with one email at once: the second hits the unique key.
      res.status(400).json({ message: "User already exists" });
    }
  })
);

auth.post(
  "/signin",
  rateLimit(limits.signinIp, byIp, "sign-in attempts"),
  handle("Sign in", "Failed to sign in", async (req, res) => {
    const data = parse(SignInSchema, req.body, res);
    if (!data) return;

    // Too many wrong passwords for this account: refuse, even a right one,
    // until the window ends. Keyed by email so changing IP doesn't help.
    const account = `email:${data.email.toLowerCase()}`;
    const locked = limits.signinFailures.blockedFor(account);
    if (locked) return tooMany(res, locked, "failed sign-ins for this account");

    const user = await prismaClient.user.findUnique({ where: { email: data.email } });
    // One answer for "no such account" and "wrong password", and the same
    // bcrypt work for both, so neither the message nor the timing says
    // whether an email is registered.
    const ok = user ? await checkPassword(data.password, user.password) : await burnPasswordCheck(data.password);
    if (!user || !ok) {
      limits.signinFailures.hit(account);
      res.status(401).json({ message: "Wrong email or password" });
      return;
    }
    limits.signinFailures.reset(account);

    const token = issueAccessToken(user.id, user.email);
    res.cookie("refreshToken", issueRefreshToken(user.id, user.username), refreshCookieOptions);
    res.json({ username: user.username, token });
  })
);

auth.post(
  "/refresh-token",
  rateLimit(limits.refreshIp, byIp, "refreshes"),
  handle("Refresh token", "Failed to refresh token", async (req, res) => {
    const refreshToken = req.cookies.refreshToken;
    if (!refreshToken) {
      res.status(401).json({ message: "No refresh token provided" });
      return;
    }
    let userId: string;
    try {
      userId = verifyRefreshToken(refreshToken).userId;
    } catch {
      res.status(401).json({ message: "Invalid refresh token" });
      return;
    }
    // The account must still exist.
    const user = await prismaClient.user.findUnique({ where: { id: userId } });
    if (!user) {
      res.status(401).json({ message: "User not found" });
      return;
    }
    // A new access token, and the refresh token rotated.
    res.cookie("refreshToken", issueRefreshToken(user.id, user.username), refreshCookieOptions);
    res.json({ token: issueAccessToken(user.id, user.email), username: user.username });
  })
);

auth.post(
  "/logout",
  handle("Logout", "Failed to log out", (_req, res) => {
    const { maxAge: _maxAge, ...clearOptions } = refreshCookieOptions;
    res.clearCookie("refreshToken", clearOptions);
    res.json({ message: "Logged out" });
  })
);
