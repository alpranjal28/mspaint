import express from "express";
import { middleware } from "./middleware.js";
import {
  issueAccessToken,
  hashPassword,
  checkPassword,
  burnPasswordCheck,
  issueRefreshToken,
  verifyRefreshToken,
} from "@repo/backend-common/config";
import {
  CreateUserSchema,
  SignInSchema,
  CreateRoomSchems,
} from "@repo/common/zod-types";
import cookieParser from "cookie-parser";
import { prismaClient } from "@repo/db-config";
import cors from "cors";
import { generateShareCode } from "./tools.js";
import { Limiter, byIp, rateLimit, tooMany, trustProxySetting } from "./rateLimit.js";

const app = express();
const port = process.env.PORT || 3030;
// Behind a reverse proxy, req.ip is the proxy's address unless Express is
// told how many hops to trust. Per-IP limits depend on it. See TRUST_PROXY.
app.set("trust proxy", trustProxySetting());

// --- Rate limits (per process, in memory) ---
const MIN = 60_000;
const limits = {
  /** Sign-in attempts from one IP, right or wrong. */
  signinIp: new Limiter(20, 15 * MIN),
  /** Wrong passwords for one account, from anywhere: then it's locked for the window. */
  signinFailures: new Limiter(5, 15 * MIN),
  /** Accounts created from one IP. */
  signupIp: new Limiter(5, 60 * MIN),
  /** Token refreshes from one IP. */
  refreshIp: new Limiter(60, 15 * MIN),
  /** Share-code join attempts by one user (codes are guessable otherwise). */
  joinUser: new Limiter(20, 15 * MIN),
};

// middleware
// The refresh token lives in an httpOnly cookie, so the browser must be allowed
// to send credentials cross-origin (web :3000 -> api :3030 in development).
// `origin: "*"` cannot be combined with credentials, so list the web origins.
const allowedOrigins = (
  process.env.CORS_ORIGINS ??
  "http://localhost:3000,http://localhost:3100,https://draw.altherius.in"
)
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

app.use(express.json());
app.use(cors({ origin: allowedOrigins, credentials: true }));
app.use(cookieParser());

const refreshCookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: "lax" as const,
  maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
};

// Turn a zod error into a response the frontend can show as-is.
function validationError(error: {
  issues: { path: (string | number)[]; message: string }[];
}) {
  const issue = error.issues[0];
  const field = issue?.path.join(".");
  return {
    message: issue
      ? `${field ? `${field}: ` : ""}${issue.message}`
      : "Invalid request",
    issues: error.issues,
  };
}

// routes
app.get("/", (req, res) => {
  res.send("Hello from http-backend!");
});

// auth routes
// signup user
app.post("/signup", rateLimit(limits.signupIp, byIp, "sign-ups"), async (req, res) => {
  const parsedData = CreateUserSchema.safeParse(req.body);
  if (!parsedData.success) {
    res.status(400).json(validationError(parsedData.error));
    return;
  }

  // check if user exists
  const user = await prismaClient.user.findUnique({
    where: {
      email: parsedData.data.email,
    },
  });
  if (user) {
    res.status(400).json({ message: "User already exists" });
    return;
  }

  // create user
  try {
    const hashedPassword = await hashPassword(parsedData.data.password);
    const createdUser = await prismaClient.user.create({
      data: {
        username: parsedData.data.username,
        email: parsedData.data.email,
        password: hashedPassword,
        photo:
          "https://cdn.pixabay.com/photo/2017/07/18/23/40/group-2517459_1280.png",
      },
    });

    const token = issueAccessToken(createdUser.id, createdUser.email);
    const refToken = issueRefreshToken(createdUser.id, createdUser.username);

    res.cookie("refreshToken", refToken, refreshCookieOptions);

    res.json({ username: createdUser.username, token });
  } catch (e) {
    res.status(400).json({ message: "User already exists" });
    return;
  }
});

// signin user
app.post("/signin", rateLimit(limits.signinIp, byIp, "sign-in attempts"), async (req, res) => {
  try {
    const data = SignInSchema.safeParse(req.body);
    if (!data.success) {
      res.status(400).json(validationError(data.error));
      return;
    }

    // Too many wrong passwords for this account: refuse, even a right one,
    // until the window ends. Keyed by email so changing IP doesn't help.
    const account = `email:${data.data.email.toLowerCase()}`;
    const locked = limits.signinFailures.blockedFor(account);
    if (locked) return tooMany(res, locked, "failed sign-ins for this account");

    const user = await prismaClient.user.findUnique({
      where: {
        email: data.data.email,
      },
    });
    // One answer for "no such account" and "wrong password", and the same
    // bcrypt work for both, so neither the message nor the timing says
    // whether an email is registered.
    const ok = user
      ? await checkPassword(data.data.password, user.password)
      : await burnPasswordCheck(data.data.password);
    if (!user || !ok) {
      limits.signinFailures.hit(account);
      res.status(401).json({ message: "Wrong email or password" });
      return;
    }
    limits.signinFailures.reset(account);

    const token = issueAccessToken(user.id, user.email);
    const refToken = issueRefreshToken(user.id, user.username);
    const username = user.username;

    res.cookie("refreshToken", refToken, refreshCookieOptions);

    res.json({ username, token });
  } catch (error) {
    console.error("Sign in error:", error);
    res.status(500).json({ message: "Failed to sign in" });
  }
});

app.post("/refresh-token", rateLimit(limits.refreshIp, byIp, "refreshes"), async (req, res) => {
  try {
    const refreshToken = req.cookies.refreshToken;
    if (!refreshToken) {
      res.status(401).json({ message: "No refresh token provided" });
      return;
    }

    // Verify the refresh token
    let payload: any;
    try {
      payload = verifyRefreshToken(refreshToken);
    } catch (err) {
      res.status(401).json({ message: "Invalid refresh token" });
      return;
    }

    // Optionally, check if user still exists
    const user = await prismaClient.user.findUnique({
      where: { id: payload.userId },
    });
    if (!user) {
      res.status(401).json({ message: "User not found" });
      return;
    }

    // Issue new access token (and optionally a new refresh token)
    const newAccessToken = issueAccessToken(user.id, user.email);
    // Optionally rotate refresh token:
    const newRefreshToken = issueRefreshToken(user.id, user.username);

    res.cookie("refreshToken", newRefreshToken, refreshCookieOptions);

    res.json({ token: newAccessToken, username: user.username });
  } catch (err) {
    res.status(500).json({ message: "Failed to refresh token" });
  }
});

app.post("/logout", (req, res) => {
  try {
    const { maxAge: _maxAge, ...clearOptions } = refreshCookieOptions;
    res.clearCookie("refreshToken", clearOptions);
    res.json({ message: "Logged out" });
  } catch (error) {
    console.error("Logout error:", error);
    res.status(500).json({ message: "Failed to log out" });
  }
});

// room routes
app.post("/room", middleware, async (req, res) => {
  console.log("crossed middleware");

  try {
    const parsedData = CreateRoomSchems.safeParse(req.body);
    if (!parsedData.success) {
      res.status(400).json(validationError(parsedData.error));
      return;
    }
    console.log("pardsedData => ", parsedData);

    // Check if room name already exists
    const existingRoom = await prismaClient.room.findFirst({
      where: { slug: parsedData.data.name },
    });
    if (existingRoom) {
      res.status(400).json({ message: "Room name already exists" });
      return;
    }

    const shareCode = await uniqueCode();
    const viewCode = await uniqueCode();
    const room = await prismaClient.room.create({
      data: {
        adminId: req.user.userId, // the creator owns the room
        slug: parsedData.data.name,
        shareCode,
        viewCode,
      },
    });

    res.json({ room });
  } catch (error) {
    console.log("create room error => ", error);
    res.status(400).json({ message: "Room already exists" });
    return;
  }
});

// Ask to join another user's room with its share code. The owner approves
// or denies the request; until then the requester only sees a waiting screen.
const DENY_COOLDOWN_MS = 10 * 60 * 1000;

/** Roles as the API names them; stored as "member" / "viewer". */
type Role = "editor" | "viewer";
const roleOf = (stored: string | null | undefined): Role => (stored === "viewer" ? "viewer" : "editor");
const storedRole = (role: Role) => (role === "viewer" ? "viewer" : "member");

/** A code no room uses yet, as either its edit or its view-only code. */
async function uniqueCode(): Promise<string> {
  for (;;) {
    const code = generateShareCode();
    const taken = await prismaClient.room.findFirst({
      where: { OR: [{ shareCode: code }, { viewCode: code }] },
      select: { id: true },
    });
    if (!taken) return code;
  }
}

/** Rooms from before view-only access get their view code on first use. */
async function ensureViewCode(room: { id: number; viewCode: string | null }): Promise<string> {
  if (room.viewCode) return room.viewCode;
  const viewCode = await uniqueCode();
  await prismaClient.room.update({ where: { id: room.id }, data: { viewCode } });
  return viewCode;
}

const joinLimit = rateLimit(limits.joinUser, (req) => `user:${req.user.userId}`, "join attempts");
app.post("/room/join", middleware, joinLimit, async (req, res) => {
  try {
    const code = String(req.body?.code ?? "").trim().toUpperCase();
    if (!code) {
      res.status(400).json({ message: "Share code is required" });
      return;
    }

    const userId = req.user.userId;
    const room = await prismaClient.room.findFirst({
      where: { OR: [{ shareCode: code }, { viewCode: code }] },
    });
    if (!room) {
      res.status(404).json({ message: "No room with that code" });
      return;
    }
    // The code decides what's asked for; the owner can change it later.
    const role: Role = room.viewCode === code ? "viewer" : "editor";
    if (room.adminId === userId) {
      res.status(400).json({ message: "That's your own room" });
      return;
    }

    const existing = await prismaClient.roomParticipant.findUnique({
      where: { userId_roomId: { userId, roomId: room.id } },
    });
    if (existing?.status === "approved") {
      res.status(400).json({ message: "You're already in this room" });
      return;
    }
    if (existing?.status === "pending") {
      // Asking again with the other code changes what's asked for.
      if (roleOf(existing.role) !== role) {
        await prismaClient.roomParticipant.update({
          where: { id: existing.id },
          data: { role: storedRole(role) },
        });
      }
      res.json({ message: "Request already sent", roomId: room.id, status: "pending", role });
      return;
    }
    if (
      existing?.status === "denied" &&
      existing.deniedAt &&
      Date.now() - existing.deniedAt.getTime() < DENY_COOLDOWN_MS
    ) {
      res.status(429).json({
        message: "The owner declined your request. Try again in a few minutes.",
      });
      return;
    }

    // New request, or a fresh one after the cooldown.
    await prismaClient.roomParticipant.upsert({
      where: { userId_roomId: { userId, roomId: room.id } },
      create: { userId, roomId: room.id, status: "pending", role: storedRole(role) },
      update: { status: "pending", deniedAt: null, joinedAt: new Date(), role: storedRole(role) },
    });

    res.json({ message: "Request sent", roomId: room.id, status: "pending", role });
  } catch (error) {
    console.error("Join room error:", error);
    res.status(500).json({ message: "Failed to join room" });
  }
});

// list all rooms
app.get("/rooms", middleware, async (req, res) => {
  try {
    const userId = req.user.userId;

    const ownedRooms = await prismaClient.room.findMany({
      where: { adminId: userId },
      select: {
        id: true,
        slug: true,
        shareCode: true,
        viewCode: true,
        createdAt: true,
        participants: { select: { status: true } },
      },
      orderBy: { createdAt: "desc" },
    });

    // Rooms the user joined, or asked to join and is waiting on.
    const memberships = await prismaClient.roomParticipant.findMany({
      where: { userId, status: { in: ["approved", "pending"] } },
      select: {
        status: true,
        role: true,
        joinedAt: true,
        room: { select: { id: true, slug: true } },
      },
      orderBy: { joinedAt: "desc" },
    });

    const viewCodes = await Promise.all(ownedRooms.map((room) => ensureViewCode(room)));
    const rooms = [
      ...ownedRooms.map((room: (typeof ownedRooms)[0], i: number) => ({
        id: room.id,
        name: room.slug,
        shareCode: room.shareCode || null,
        viewCode: viewCodes[i],
        role: "editor" as Role,
        createdAt: room.createdAt.toISOString(),
        isOwner: true,
        pendingCount: room.participants.filter((p: { status: string }) => p.status === "pending").length,
        memberCount: room.participants.filter((p: { status: string }) => p.status === "approved").length,
      })),
      ...memberships.map((m: (typeof memberships)[0]) => ({
        id: m.room.id,
        name: m.room.slug,
        joinedAt: m.joinedAt.toISOString(),
        isOwner: false,
        status: m.status,
        role: roleOf(m.role),
      })),
    ];

    res.json({ rooms });
  } catch (error) {
    console.error("Get rooms error:", error);
    res.status(500).json({ message: "Failed to fetch rooms" });
  }
});

// join the room
app.get("/room/:roomId", middleware, async (req, res) => {
  try {
    const roomId = Number(req.params.roomId);
    if (!Number.isInteger(roomId)) {
      res.status(400).json({ message: "Invalid room ID" });
      return;
    }
    const userId = req.user.userId;

    // Check if user has access to room
    const hasAccess = await prismaClient.room.findFirst({
      where: {
        id: roomId,
        OR: [
          { adminId: userId },
          { participants: { some: { userId, status: "approved" } } },
        ],
      },
    });

    if (!hasAccess) {
      res.status(403).json({ message: "Access denied" });
      return;
    }

    console.log("get messages from roomId -> ", roomId);

    // get messages from room
    const messages = await prismaClient.chat.findMany({
      where: {
        roomId: roomId,
      },
      orderBy: {
        createdAt: "desc",
      },
    });

    res.json({ messages });
  } catch (error) {
    console.error("Get room messages error:", error);
    res.status(500).json({ message: "Failed to fetch room messages" });
  }
});

// The room's live shapes, a page at a time, oldest first: what the canvas
// loads. Erased rows stay out, and only the stored payload goes over the
// wire, so a big room starts drawing after the first page instead of after
// its whole history.
const SHAPE_PAGE = 1000;
const SHAPE_PAGE_MAX = 5000;
app.get("/room/:roomId/shapes", middleware, async (req, res) => {
  try {
    const roomId = Number(req.params.roomId);
    const after = req.query.after === undefined ? 0 : Number(req.query.after);
    const limit = req.query.limit === undefined ? SHAPE_PAGE : Number(req.query.limit);
    if (!Number.isInteger(roomId) || !Number.isInteger(after) || after < 0 || !Number.isInteger(limit) || limit < 1) {
      res.status(400).json({ message: "Invalid request" });
      return;
    }
    const userId = req.user.userId;
    const hasAccess = await prismaClient.room.findFirst({
      where: {
        id: roomId,
        OR: [{ adminId: userId }, { participants: { some: { userId, status: "approved" } } }],
      },
      select: { id: true },
    });
    if (!hasAccess) {
      res.status(403).json({ message: "Access denied" });
      return;
    }
    const take = Math.min(limit, SHAPE_PAGE_MAX);
    const rows = await prismaClient.chat.findMany({
      where: { roomId, erased: false, id: { gt: after } },
      orderBy: { id: "asc" },
      take,
      select: { id: true, message: true },
    });
    res.json({
      shapes: rows.map((r: { message: string }) => r.message),
      // Where the next page starts; null when this was the last.
      next: rows.length === take ? rows[rows.length - 1]!.id : null,
    });
  } catch (error) {
    console.error("Get room shapes error:", error);
    res.status(500).json({ message: "Failed to fetch shapes" });
  }
});

// A room's comments, oldest first, for anyone with access to it. Live
// changes arrive over the WebSocket (see apps/ws-backend), in this same shape.
const COMMENTS_MAX = 5_000;
app.get("/room/:roomId/comments", middleware, async (req, res) => {
  try {
    const roomId = Number(req.params.roomId);
    if (!Number.isInteger(roomId)) {
      res.status(400).json({ message: "Invalid request" });
      return;
    }
    const userId = req.user.userId;
    const room = await prismaClient.room.findFirst({
      where: {
        id: roomId,
        OR: [{ adminId: userId }, { participants: { some: { userId, status: "approved" } } }],
      },
      select: {
        adminId: true,
        admin: { select: { id: true, username: true } },
        participants: { where: { status: "approved" }, select: { user: { select: { id: true, username: true } } } },
      },
    });
    if (!room) {
      res.status(403).json({ message: "Access denied" });
      return;
    }
    const rows = await prismaClient.comment.findMany({
      where: { roomId },
      orderBy: { createdAt: "asc" },
      take: COMMENTS_MAX,
      select: {
        id: true,
        shapeId: true,
        parentId: true,
        body: true,
        resolved: true,
        resolvedAt: true,
        resolvedById: true,
        createdAt: true,
        userId: true,
        user: { select: { username: true } },
        mentions: { select: { userId: true, user: { select: { username: true } } } },
      },
    });
    const unread = await prismaClient.commentMention.findMany({
      where: { userId, roomId, readAt: null },
      select: { commentId: true },
    });
    const resolverIds = [...new Set(rows.map((r) => r.resolvedById).filter((id): id is string => !!id))];
    const resolvers = new Map(
      (
        await prismaClient.user.findMany({ where: { id: { in: resolverIds } }, select: { id: true, username: true } })
      ).map((u) => [u.id, u.username])
    );
    res.json({
      comments: rows.map((c) => ({
        id: c.id,
        shapeId: c.shapeId,
        parentId: c.parentId,
        body: c.body,
        author: { id: c.userId, username: c.user.username },
        createdAt: c.createdAt.toISOString(),
        resolved: c.resolved,
        resolvedBy: c.resolvedById ? (resolvers.get(c.resolvedById) ?? null) : null,
        resolvedAt: c.resolvedAt?.toISOString() ?? null,
        mentions: c.mentions.map((m) => ({ id: m.userId, username: m.user.username })),
      })),
      // Who's asking: they may delete their own comments, the owner any.
      me: { id: userId, owner: room.adminId === userId },
      // Who can be @mentioned: the owner and approved members.
      people: [room.admin, ...room.participants.map((p) => p.user)],
      // Comments that mention the caller, not yet seen.
      unread: unread.map((m) => m.commentId),
    });
  } catch (error) {
    console.error("Get comments error:", error);
    res.status(500).json({ message: "Failed to fetch comments" });
  }
});

// Marks the caller's @mentions in a room as seen: the given comment ids, or
// all of them. Answers with what's still unread.
app.post("/room/:roomId/mentions/read", middleware, async (req, res) => {
  try {
    const roomId = Number(req.params.roomId);
    const ids = req.body?.commentIds;
    const valid =
      ids === undefined || (Array.isArray(ids) && ids.length <= 1000 && ids.every((i: unknown) => typeof i === "string"));
    if (!Number.isInteger(roomId) || !valid) {
      res.status(400).json({ message: "Invalid request" });
      return;
    }
    const userId = req.user.userId;
    const room = await prismaClient.room.findFirst({
      where: {
        id: roomId,
        OR: [{ adminId: userId }, { participants: { some: { userId, status: "approved" } } }],
      },
      select: { id: true },
    });
    if (!room) {
      res.status(403).json({ message: "Access denied" });
      return;
    }
    await prismaClient.commentMention.updateMany({
      where: { userId, roomId, readAt: null, ...(ids && { commentId: { in: ids } }) },
      data: { readAt: new Date() },
    });
    const left = await prismaClient.commentMention.findMany({
      where: { userId, roomId, readAt: null },
      select: { commentId: true },
    });
    res.json({ unread: left.map((m) => m.commentId) });
  } catch (error) {
    console.error("Read mentions error:", error);
    res.status(500).json({ message: "Failed to update mentions" });
  }
});

// current user delete an owned room 
app.delete(
  "/room/:roomId/delete",
  middleware,
  async (req, res): Promise<void> => {
    try {
      const roomId = Number(req.params.roomId);
      if (isNaN(roomId)) {
        res.status(400).json({ message: "Invalid room ID" });
        return;
      }

      const userId = req.user.userId;

      // Check if room exists and user is admin
      const room = await prismaClient.room.findFirst({
        where: {
          id: roomId,
          adminId: userId,
        },
      });

      if (!room) {
        res.status(404).json({
          message: "Room not found or you don't have permission to delete it",
        });
        return;
      }

      // Delete all related records first (due to foreign key constraints)
      await prismaClient.$transaction([
        prismaClient.commentMention.deleteMany({
          where: { roomId },
        }),
        prismaClient.comment.deleteMany({
          where: { roomId },
        }),
        prismaClient.chat.deleteMany({
          where: { roomId },
        }),
        prismaClient.roomParticipant.deleteMany({
          where: { roomId },
        }),
        prismaClient.room.delete({
          where: { id: roomId },
        }),
      ]);

      res.status(200).json({
        message: "Room deleted successfully",
        roomId,
      });
      return;
    } catch (error) {
      console.error("Delete room error:", error);
      res.status(500).json({ message: "Failed to delete room" });
      return;
    }
  }
);

// leave a room where current user is participant in
app.post("/room/:roomId/leave", middleware, async (req, res) => {
  try {
    const roomId = Number(req.params.roomId);
    if (isNaN(roomId)) {
      res.status(400).json({ message: "Invalid room ID" });
      return;
    }

    const userId = req.user.userId;

    // Check if user is a participant
    const participant = await prismaClient.roomParticipant.findUnique({
      where: {
        userId_roomId: {
          userId,
          roomId,
        },
      },
    });

    if (!participant || participant.status === "denied") {
      res.status(404).json({ message: "You are not a member of this room" });
      return;
    }

    // Remove user from room
    await prismaClient.roomParticipant.delete({
      where: {
        userId_roomId: {
          userId,
          roomId,
        },
      },
    });

    res.json({ message: "Left room successfully" });
  } catch (error) {
    console.error("Leave room error:", error);
    res.status(500).json({ message: "Failed to leave room" });
  }
});

// --- Owner: members, join requests, share code ---

// Resolves the room id when the caller owns it; otherwise answers and returns null.
async function requireOwnedRoom(req: express.Request, res: express.Response) {
  const roomId = Number(req.params.roomId);
  if (!Number.isInteger(roomId)) {
    res.status(400).json({ message: "Invalid room ID" });
    return null;
  }
  const room = await prismaClient.room.findFirst({
    where: { id: roomId, adminId: req.user.userId },
    select: { id: true },
  });
  if (!room) {
    res.status(404).json({ message: "Room not found or you don't own it" });
    return null;
  }
  return roomId;
}

app.get("/room/:roomId/members", middleware, async (req, res) => {
  try {
    const roomId = await requireOwnedRoom(req, res);
    if (roomId === null) return;
    const participants = await prismaClient.roomParticipant.findMany({
      where: { roomId, status: { in: ["approved", "pending"] } },
      select: {
        userId: true,
        status: true,
        role: true,
        joinedAt: true,
        user: { select: { username: true } },
      },
      orderBy: { joinedAt: "asc" },
    });
    res.json({
      members: participants.map((p: (typeof participants)[0]) => ({
        userId: p.userId,
        username: p.user.username,
        status: p.status,
        role: roleOf(p.role),
        since: p.joinedAt.toISOString(),
      })),
    });
  } catch (error) {
    console.error("List members error:", error);
    res.status(500).json({ message: "Failed to load members" });
  }
});

// Approve or deny a pending request.
app.post("/room/:roomId/requests/:userId/:decision", middleware, async (req, res) => {
  try {
    const roomId = await requireOwnedRoom(req, res);
    if (roomId === null) return;
    const decision = req.params.decision;
    if (decision !== "approve" && decision !== "deny") {
      res.status(400).json({ message: "Decision must be approve or deny" });
      return;
    }
    const result = await prismaClient.roomParticipant.updateMany({
      where: { roomId, userId: req.params.userId, status: "pending" },
      data:
        decision === "approve"
          ? { status: "approved", joinedAt: new Date() }
          : { status: "denied", deniedAt: new Date() },
    });
    if (result.count === 0) {
      res.status(404).json({ message: "No pending request from that user" });
      return;
    }
    res.json({ message: decision === "approve" ? "Approved" : "Denied" });
  } catch (error) {
    console.error("Request decision error:", error);
    res.status(500).json({ message: "Failed to update request" });
  }
});

// Remove an approved member. The live server drops their connection on its
// next membership check (every couple of seconds).
app.delete("/room/:roomId/members/:userId", middleware, async (req, res) => {
  try {
    const roomId = await requireOwnedRoom(req, res);
    if (roomId === null) return;
    const result = await prismaClient.roomParticipant.deleteMany({
      where: { roomId, userId: req.params.userId, status: "approved" },
    });
    if (result.count === 0) {
      res.status(404).json({ message: "That user isn't a member" });
      return;
    }
    res.json({ message: "Removed" });
  } catch (error) {
    console.error("Remove member error:", error);
    res.status(500).json({ message: "Failed to remove member" });
  }
});

// Issue a new share code; the old one stops working immediately.
app.post("/room/:roomId/share-code/reset", middleware, async (req, res) => {
  try {
    const roomId = await requireOwnedRoom(req, res);
    if (roomId === null) return;
    const shareCode = await uniqueCode();
    await prismaClient.room.update({ where: { id: roomId }, data: { shareCode } });
    res.json({ shareCode });
  } catch (error) {
    console.error("Reset share code error:", error);
    res.status(500).json({ message: "Failed to reset share code" });
  }
});

// Issue a new view-only code; the old one stops working immediately.
app.post("/room/:roomId/view-code/reset", middleware, async (req, res) => {
  try {
    const roomId = await requireOwnedRoom(req, res);
    if (roomId === null) return;
    const viewCode = await uniqueCode();
    await prismaClient.room.update({ where: { id: roomId }, data: { viewCode } });
    res.json({ viewCode });
  } catch (error) {
    console.error("Reset view code error:", error);
    res.status(500).json({ message: "Failed to reset view-only code" });
  }
});

// Let a member (or someone asking) edit, or only view. Open canvases switch
// within a couple of seconds.
app.post("/room/:roomId/members/:userId/role", middleware, async (req, res) => {
  try {
    const roomId = await requireOwnedRoom(req, res);
    if (roomId === null) return;
    const role = req.body?.role;
    if (role !== "editor" && role !== "viewer") {
      res.status(400).json({ message: "Role must be editor or viewer" });
      return;
    }
    const result = await prismaClient.roomParticipant.updateMany({
      where: { roomId, userId: req.params.userId, status: { in: ["approved", "pending"] } },
      data: { role: storedRole(role) },
    });
    if (result.count === 0) {
      res.status(404).json({ message: "That user isn't a member" });
      return;
    }
    res.json({ message: "Role updated", role });
  } catch (error) {
    console.error("Change role error:", error);
    res.status(500).json({ message: "Failed to change role" });
  }
});

app.get("/chats/:slug", middleware, async (req, res) => {
  try {
    const slug = req.params.slug;
    const userId = req.user.userId;

    // Members only, and never the share code: room names are guessable and
    // the share code is what lets someone join.
    const room = await prismaClient.room.findFirst({
      where: {
        slug,
        OR: [
          { adminId: userId },
          { participants: { some: { userId, status: "approved" } } },
        ],
      },
      select: { id: true, slug: true },
    });
    if (!room) {
      res.status(404).json({ message: "Room not found" });
      return;
    }

    res.json({ roomId: room });
  } catch (error) {
    console.error("Get room by slug error:", error);
    res.status(500).json({ message: "Failed to fetch room by slug" });
  }
});

// Erased shapes stay a day, so undo can bring them back, then go for good,
// with the comments on them (see purge_erased_shapes in the migrations).
const ERASED_KEEP_MS = 24 * 60 * 60 * 1000;
setInterval(
  async () => {
    const cutoff = new Date(Date.now() - ERASED_KEEP_MS);
    try {
      const [row] = await prismaClient.$queryRaw<{ n: number }[]>`SELECT purge_erased_shapes(${cutoff}::timestamp(3)) AS n`;
      if (row?.n) console.log(`Permanently deleted ${row.n} shapes (erased > 24h), with their comments`);
    } catch (err) {
      console.error("Error during permanent shape cleanup:", err);
    }
  },
  60 * 60 * 1000
); // Run every hour

app.listen(Number(port), "0.0.0.0", () => {
  console.log(`http-backend listening on port ${port}`);
});
