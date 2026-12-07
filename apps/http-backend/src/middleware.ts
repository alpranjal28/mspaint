import { NextFunction, Request, Response } from "express";
import { verifyAccessToken } from "@repo/backend-common/config";
import { prismaClient } from "@repo/db-config";

declare global {
  namespace Express {
    interface Request {
      user?: any;
    }
  }
}

export async function middleware(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const token = req.headers.authorization;

  if (!token) {
    res.status(401).json({ message: "No token provided" });
    return;
  }

  let payload: any;
  try {
    payload = verifyAccessToken(token);
  } catch (error) {
    res.status(401).json({ message: "Invalid token" });
    return;
  }

  // A well-signed token is not enough: the account behind it must still exist
  // (e.g. after a DB reset), otherwise writes fail on foreign keys and the UI
  // treats a ghost session as signed in.
  try {
    const user = payload?.userId
      ? await prismaClient.user.findUnique({
          where: { id: payload.userId },
          select: { id: true },
        })
      : null;
    if (!user) {
      res.status(401).json({ message: "Account not found" });
      return;
    }
  } catch (error) {
    console.error("Auth lookup error:", error);
    res.status(500).json({ message: "Failed to verify session" });
    return;
  }

  req.user = payload;
  next();
}
