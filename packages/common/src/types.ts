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

// --- Sharing a local board: POST /rooms/import ---
// The web app runs the same checks first, to leave out what would be refused.

/** Limits on one shared board. */
export const IMPORT_MAX_SHAPES = 5_000;
export const IMPORT_MAX_BYTES = 5 * 1024 * 1024;
/** One shape, as stored: the most the live server takes in a message. */
export const IMPORT_SHAPE_MAX_BYTES = 1024 * 1024;

// JSON has no NaN or Infinity (they arrive as null), but it does have 1e999.
const coord = z.number().finite().min(-1e9).max(1e9);
const shapeId = z.string().min(1).max(100);
const label = z.string().max(100_000).optional();
/** Only plain hex, as the palette has. */
const colour = z.string().regex(/^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, "Not a colour");

/** Mirrors `Shapes` in apps/web/draw/http.ts: a new field there goes here too, or sharing drops it. */
const Shape = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("rect"),
    x: coord,
    y: coord,
    width: coord,
    height: coord,
    kind: z.enum(["rounded", "diamond", "triangle", "sticky", "frame", "image"]).optional(),
    label,
    imageId: z.string().uuid().optional(),
  }),
  z.object({ type: z.literal("ellipse"), x: coord, y: coord, rx: coord, ry: coord, label }),
  z.object({
    type: z.literal("line"),
    x: coord,
    y: coord,
    x2: coord,
    y2: coord,
    arrowEnd: z.boolean().optional(),
    startBind: shapeId.optional(),
    endBind: shapeId.optional(),
  }),
  z.object({
    type: z.literal("pencil"),
    points: z.array(z.object({ x: coord, y: coord })).min(1).max(50_000),
    highlight: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("text"),
    x: coord,
    y: coord,
    text: z.string().max(100_000),
    fontSize: z.number().positive().max(100_000),
  }),
]);

/**
 * One shape of a shared board. Unknown fields are dropped, and it's always
 * stored as a "draw", whatever the client last did to it.
 */
export const ImportShape = z
  .object({
    id: shapeId,
    shape: Shape,
    color: colour.optional(),
    strokeWidth: z.number().min(0).max(10_000).optional(),
    fill: z.enum(["none", "solid", "hatch", "rough", "scribble"]).optional(),
    fillColor: colour.optional(),
    z: coord.optional(),
    group: shapeId.optional(),
    timestamp: z.number().finite(),
  })
  .transform((s) => ({ ...s, function: "draw" as const }));
export type ImportShape = z.infer<typeof ImportShape>;

export const ImportBody = z.object({
  name: z.string().trim().min(3).max(20),
  shapes: z
    .array(ImportShape)
    .max(IMPORT_MAX_SHAPES, `A room can start with at most ${IMPORT_MAX_SHAPES} shapes`)
    .refine((all) => new Set(all.map((s) => s.id)).size === all.length, "Two shapes have the same id"),
});
