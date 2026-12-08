import { z } from "zod";

export const CreateUserSchema = z.object({
  username: z.string().trim().min(3).max(20),
  email: z.string().email().nonempty(),
  // bcrypt only reads the first 72 bytes: longer would silently be ignored.
  password: z
    .string()
    .min(6, "Password must be at least 6 characters")
    .max(72, "Password must be at most 72 characters"),
});

export const SignInSchema = z.object({
  email: z.string().email().nonempty(),
  password: z.string().nonempty().max(256),
});

export const CreateRoomSchems = z.object({
  name: z.string().nonempty().min(3).max(20),
});

// --- Route params, queries and bodies (http-backend) ---

/** Room ids: positive whole numbers that fit Postgres INTEGER. */
const roomIdMessage = { message: "Invalid room ID" };
const intId = z.coerce.number(roomIdMessage).int(roomIdMessage).positive(roomIdMessage).max(2_147_483_647, roomIdMessage);
/** User ids are uuids; anything else matches no one, so it's a 400. */
const userId = z.string().uuid("Invalid user ID");

export const RoomParams = z.object({ roomId: intId });
export type RoomParams = z.infer<typeof RoomParams>;
export const MemberParams = RoomParams.extend({ userId });
export const DecisionParams = MemberParams.extend({
  decision: z.enum(["approve", "deny"], { message: "Decision must be approve or deny" }),
});
export const SlugParams = z.object({ slug: z.string().min(1).max(100) });

/** A page of rows by id: those after (or, newest first, before) a cursor. */
export const PageQuery = z.object({
  after: z.coerce.number().int().min(0).optional(),
  before: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).optional(),
});

export const JoinBody = z.object({
  code: z
    .string({ message: "Share code is required" })
    .trim()
    .min(1, "Share code is required")
    .max(32)
    .transform((c) => c.toUpperCase()),
});
export const RoleBody = z.object({
  role: z.enum(["editor", "viewer"], { message: "Role must be editor or viewer" }),
});
export const MentionsReadBody = z.object({
  commentIds: z.array(z.string().max(64)).max(1000).optional(),
});
export const ImageParams = RoomParams.extend({ imageId: z.string().uuid("Invalid image ID") });
