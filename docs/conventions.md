# Engineering conventions

How the code is laid out, how the pieces talk to each other, and the rules to
keep when you change them. For UI rules, see [design-system.md](design-system.md).

## Repo layout

Turborepo with pnpm 8.15.6.

| Path | What |
| --- | --- |
| `apps/web` | Next.js 15 (App Router), React 19, Tailwind 3. The UI and canvas engine. |
| `apps/http-backend` | Express API on port **3030**: auth, rooms and membership, history |
| `apps/ws-backend` | `ws` server on port **8080**: live drawing, cursors, join gating |
| `packages/db-config` | Prisma schema, migrations, local Postgres `compose.yml`, and the room access rule (`src/access.ts`) both servers use |
| `packages/common` | Zod schemas shared by the frontend and backend, including the API's params, queries and bodies |
| `packages/backend-common` | JWT sign and verify, shared by both servers |
| `e2e` | Playwright end-to-end tests, run against the local stack |

Inside `apps/web`:

- `app/`: routes.
- `components/`: feature components, with shared primitives in `components/ui/`.
  The canvas page is `Canvas.tsx` (state and layout); its pieces are in
  `components/canvas/`: the tool list and the `Tools` enum (`tools.ts`), the
  toolbar, style panel, export menu, presenter bar, presence list,
  connection banner, small controls, and the shared panel classes
  (`styles.ts`).
- `draw/`: the canvas engine. `Game.ts` is the `Game` class. Around it:
  - `http.ts`: shape types, the history fetch, and image upload/download;
  - `constants.ts` (sizes, timings, limits), `types.ts` (Game's own state),
    `geometry.ts`, `kinds.ts` (`isImage`, `isFrame`, …), `paint.ts`
    (colours, drawing helpers), `clipboard.ts`;
  - `shapes.ts`: plain functions of a shape's data (`styleOf`, position,
    moving, the label box, the resize cursor);
  - `strokes.ts`: drawing helpers that take the context as an argument
    (outlines, tape, arrowheads, rough fill, label wrapping). Pass
    `this.ctx` at the call: export swaps it for its own canvas or an
    `SvgContext`;
  - `outbox.ts`: the `Outbox`, shape writes waiting for the server's echo;
  - `laser.ts`: the `LaserPointer`, everyone's laser trails and our batching;
  - `images.ts`: preparing files, and the `ImageStore`, the room's pictures
    and our upload queue;
  - `connection.ts`: what a board is connected to (`BoardConnection`), and
    the room's live link; `localConnection.ts` and `localStore.ts`: the
    board kept in the browser (see Local board);
  - `svgContext.ts`, `pdf.ts`.

  New code that doesn't need the board's state goes in these, not in
  `Game.ts`. A part with its own state goes in a class like `Outbox` or
  `ImageStore`, with a small host object for what it needs from `Game`.
- `src/lib/auth.ts`: everything about the session.
- `config.ts`: backend URLs chosen by `NODE_ENV`.

## Running locally

```sh
pnpm dev:local   # starts Postgres (docker compose), runs migrations, starts all apps
pnpm db:up       # just the database
pnpm db:down     # stop the database (data persists in volume mspaint_postgres)
```

- The database is the `mspaint-postgres` container on host port **5434**, with
  user, password and database all `mspaint`. It is deliberately separate from
  other projects' Postgres on 5432 and 5433.
- `packages/db-config/.env` holds
  `DATABASE_URL=postgresql://mspaint:mspaint@localhost:5434/mspaint`.
- The first `pnpm dev:local` writes `.env.dev` (gitignored) with a random
  `JWT_SECRET` and loads it for both servers. Delete the file to rotate the
  secret, which signs everyone out. It also sets `TRUST_PROXY=true` (added to
  an existing file if missing) so the e2e tests can pick their client IP.
- If `pnpm` isn't on PATH, use `npx pnpm@8.15.6 …`.

Gotchas:

- Never delete `apps/web/.next` while the dev server is running. Stop it first.
- A production build needs `NODE_ENV=production`. With `development` it fails
  with an `<Html>` error.
- To stop the stack, kill by port or use `pgrep -f "[t]urbo run dev"`. A plain
  `pkill -f turbo` matches your own shell.
- If Turbopack reports a `next/font/google` error, clear `.next` and restart.

## Frontend

### Auth and session

All of it goes through [`src/lib/auth.ts`](../apps/web/src/lib/auth.ts). Don't
read `localStorage` or call the API with raw axios outside of it.

- **Session storage:**
  - The access token (JWT) is in `localStorage` (`token`), along with the
    `username`.
  - The refresh token is an httpOnly cookie, so requests that need it use
    `withCredentials: true`.
- **Gating pages:**
  - `useRequireAuth()` on pages that need a user.
  - `useRedirectIfAuthed()` on signin and signup.
  - Both return `"checking" | "allowed"`. Render `<PageLoader />` while
    checking.
- **API calls:** `authedRequest<T>({ method, url, data })`. It:
  - attaches the token;
  - on a 401, refreshes once and retries once;
  - after that, redirects to auth with `?next=`.
- **Redirects:**
  - `redirectToAuth()` picks signin if a username is stored, otherwise signup.
  - Always pass `next` through `safeNext()`, which only allows same-site paths.
    It asks the URL parser, not the text: browsers read `/\evil.com` as
    another site.
- **Errors:** `errorMessage(err, "fallback copy")` turns any error into
  user-facing text.

### Security policy (CSP)

[`middleware.ts`](../apps/web/middleware.ts) sends a Content-Security-Policy
with every page. Scripts need the response's nonce, and pages may only
connect to our own API and live server.

- An inline `<script>` needs `nonce` (from the `x-nonce` request header, as
  in `layout.tsx`). Avoid adding any. Inline event handlers never run.
- A new outside service (fonts, analytics, an image host) must be added to
  the policy, or the browser blocks it.
- Pages are rendered per request, not prebuilt, as the nonce is new each time.
- Dev allows more (eval, the hot-reload socket), so check policy changes on
  a production build. `e2e/tests/a11y/csp.spec.ts` covers every page.

### Components

- Use `"use client"` only where needed (hooks, browser APIs).
- Route params are `params: Promise<{ … }>` (Next 15). Unwrap them with `use()`
  or `await`.
- Use named exports for shared components. Page files use default export.
- Icons come from `lucide-react` only, at `h-4 w-4` inline.
- Form schemas mirror `packages/common` (see the design system's Forms section).

### Canvas engine (`draw/Game.ts`)

- The `Game` class owns the `<canvas>`, the input, undo/redo history, and the
  WS traffic for a room. React (`Canvas.tsx`) owns only the chrome and passes
  in tool and style changes.
- Coordinates are in **world space**. Pan and zoom are applied at render time.
- Every user-visible change goes through `render()`. If a handler changes
  state, it must end in a render, otherwise the UI looks stuck (the marquee bug).
- Undo history records the **inverse** of each action (draw, erase, move,
  style, update, order, regroup). A new action type needs both undo and redo.
- One gesture is one undo step. Anything that changes several shapes at
  once (a multi-shape move or resize, delete, duplicate, paste, restyle,
  reorder, an eraser stroke, grouping) runs inside `batch()`, which records
  its actions as one `BatchAction`. Batches nest; only the outermost records.
- Colours are drawn through `this.drawn(color)` (`boardColor()`), which darkens
  them on the light theme. Stored shapes, history and messages always hold the
  original. Board-only colours (frames, placeholders, selection) come from
  `draw/paint.ts` by theme: no literal `rgba(255, 255, 255, …)`.
- `update` stores before and after snapshots of the whole shape. Use it for
  anything that changes more than position, such as a resize or a text edit.
  Don't record a history entry for a change that did nothing.
- The live link is a `RoomConnection` (`draw/connection.ts`), not a raw
  socket. It reconnects by itself, so `Game` lives through drops.
  - **Shape writes go through `sendShape()`**, never straight to the socket.
    Each one waits in an outbox until the server echoes it back (it does that
    only after storing it). Unconfirmed writes are re-sent after 5s and on
    every rejoin, so a dropped link loses nothing. Queued moves of one shape
    collapse to the latest. Our own echoed moves aren't applied again: mid-drag
    they're older than what we show.
  - **A drag or resize batches its moves.** While one runs (`live`), moves wait
    in `liveMoves` and go every `LIVE_MOVE_INTERVAL_MS` (50ms), and at once
    on release, so a selection of N shapes sends N writes per batch, not per
    pointer move. They count in `unsaved`. Each pointer move draws the board
    **once**, after the whole selection has moved: don't render per shape.
  - `animate()` runs **one** frame loop (easing, pans, strokes). Calling it
    again while a frame is queued does nothing: that frame draws. Never call
    `requestAnimationFrame(this.animate)` from elsewhere: a second loop draws
    the board twice a frame, and one per pointer move made long pans crawl.
  - Incoming shape messages draw on the next frame (`requestRender()`), one
    draw however many arrive. Save status (`sync`) reaches React at most every
    250ms: each event re-renders the page around the canvas.
  - Cursors, laser and viewport use `sendRaw()`: sent now or never.
  - On rejoin, `Game` re-sends the outbox, then reloads the board from the
    server and reconciles in place (shapes with writes still waiting keep
    their local state). Load with `fetchShapes()`, which throws, not
    `getExistingShapes()`, which returns `[]` on error and would wipe the
    board.
- **Big rooms.** The board loads with `loadShapes()`, a page at a time, and
  each page is merged in as it arrives (never swapped in: live changes made
  during the load win, and erases seen meanwhile stay erased). Rendering
  skips shapes outside the view (`onScreen()`, with bounds of pencil strokes
  and text cached per shape). Zoomed out, pencil strokes drop sub-pixel
  points, unreadable labels are skipped, tiny text is a faint bar, and
  pattern fills too fine to see become a tint. Export draws everything in
  full. Measured on 5,000 shapes: about 17ms a frame zoomed in, 65ms with
  all of it in view.
- A network error never signs anyone out: `refreshAccessToken()` throws when
  the server can't be reached and returns false only when it says no.

### Local board (`/draw`)

A board with no account, kept in the browser. It is never sent to the server.

- `Game` and the chrome talk to a `BoardConnection`: a `RoomConnection` for
  rooms, a `LocalConnection` here. Loading, saving and pictures all go
  through it, so **don't call `loadShapes`, `fetchImage` or `uploadImage`
  with a room id from `Game`**. New board features must work with both, or be
  hidden when `conn.local`.
- **No requests.** A local board makes no API or WebSocket calls, signed in
  or not: `local-board.spec.ts` fails on any. There are no guest endpoints.
- **Storage** (`localStore.ts`): IndexedDB, database `draw-app`, stores
  `shapes` and `images`, each row with its `board` (only `default` so far).
  A write is echoed to `Game` only once its transaction commits, so
  `data-unsaved` and "Saved" mean what they do in a room. The write rules
  are `handleChat`'s, except that an erase deletes the row at once (an
  un-erase carries the whole shape). Pictures no shape uses go after a day.
  Changing the stores needs a new `DB_VERSION` and an upgrade that keeps
  what people have.
- **Tabs** tell each other about saved writes over a `BroadcastChannel`.
  Every write is per shape, so two tabs don't overwrite each other.
- **Trouble:** a failed write stays in the outbox, sets `problem` (`full` or
  `blocked`) and is tried again. If storage can't be opened at all, the page
  says so and shows no canvas. After the first save the browser is asked to
  keep the data (`navigator.storage.persist()`).
- **Copy and paste:** clipboard JSON from here has `room: 0` (`LOCAL_ROOM`).
  Pasted in a room, pictures are read from this browser and uploaded there.
  A room's pictures can't be pasted here, as that needs the server.
- **Backup** (`draw/backup.ts`): the board as one JSON file, pictures inside
  as base64: `{ type: "draw-app-board", version, savedAt, shapes, images }`.
  A file may come from anyone, so opening one checks the outline and
  version, then each shape with `ImportShape`, and decodes and prepares each
  picture as if it were pasted. Bad parts are left out and counted. Files
  over 200 MB aren't made or read. Opening replaces the board in one
  transaction (`replaceBoard()`): it's all there, or the old board still is.
  Then every tab starts over (`onReset`), with the new board in view
  (`fitOnLoad`). A change to the format that old code can't read needs a new
  `version`; keep reading the old ones.
- **Sharing** (`draw/share.ts`, `ShareBoard.tsx`) copies the board into a new
  room. Nothing goes out before the dialog's Share button: opening it, or
  coming back from signing in (`/draw?share=1`, a fixed address), only shows
  what would go. The client checks each shape with the server's own schema
  (`ImportShape` in `@repo/common`) and leaves out damaged ones, gives each
  picture a new id (an image id belongs to one room for good), makes the room
  with `POST /rooms/import`, then uploads the pictures one by one. Retry
  sends only those still missing. **A new shape field goes in `ImportShape`
  too**, or sharing drops it.
- Signing in or out does nothing to it. It isn't encrypted; the board's
  dialog says so and has **Delete board**.

### Install and offline

The site can be installed as an app (a PWA). It opens on `/draw`, which also
opens offline.

- `app/manifest.ts`: name, colours, icons (`public/icons/`, and
  `app/apple-icon.png` for iPhones). The maskable icon fills its square, as
  systems cut it to their own shape.
- `public/sw.js`, the service worker, plain JavaScript with no build step:
  - **It's registered for `/draw` only** and keeps that page and
    `/_next/static` files. Rooms, sign-in and the API never pass through it.
    Don't widen the scope or keep anything with a person's data in it.
  - The page always comes from the server when it answers. The kept one is
    for no network, or a `5xx`.
  - A new version is kept only once all its files are, so what's kept always
    opens. The version before keeps its files too, for tabs still on it.
  - **If it ever goes wrong:** set `OFF = true` in it and deploy. Browsers
    check for a new one on each visit; it then removes itself and what it
    kept. Drawings aren't touched. Don't just delete the file.
  - Code loaded later with `import()` isn't named in the page, so it wouldn't
    work offline: `/draw` has none. If you add some, teach `keep()` about it.
- Production only: in dev, `registerOffline()` removes any worker left on
  that address.
- `src/lib/install.ts` knows how this browser installs (asks, or by hand in
  Safari); `InstallApp.tsx` is the button. In Safari the installed app has
  its own storage, so its board starts empty, and the instructions say so.
- Offline, the kept page runs with the nonce it came with, until the next
  online visit. That's accepted: the page has no one's data in it.

## Comments

Comments live in their own `Comment` table, not in shape rows. They aren't
drawn, undone or carried in shape history, and they have authors and a
resolved state. A thread is a root comment (`parentId` null) on a `shapeId`,
plus its replies. Resolving is per thread, on the root. `shapeId` is not a
foreign key, because shapes are `Chat` rows found by id. A comment outlives
its shape being erased, and the panel shows "Deleted shape" until undo
brings the shape back. When the erased shape is purged (see
[Erased shapes](#erased-shapes)), its comments and their mentions go with it.

The client keeps comments in React: the data in `useComments.ts`, the panel
in `CommentsPanel.tsx`. It loads them with `fetchComments()` on open and
again after each reconnect; changes that arrive live during a load win over
the load. Writes (add, resolve, reopen, delete) go through an **outbox**,
like shapes:

- They show at once. An unconfirmed comment reads "Sending…", or "Waiting
  for the connection" while offline.
- Online, the composer waits up to 8s for the echo, so a refusal keeps the
  text in the box. Offline, it clears at once and the write waits.
- Unanswered writes are re-sent every 8s, and all of them on each new link.
  Re-sends are safe: an `add` is stored once by its client-made id, resolve
  sets a state, and a delete answered "gone" counts as done.
- A write that builds on another waits for it. A reply or resolve waits for
  its thread's `add`, and a new thread waits for its shape to leave `Game`'s
  outbox (`game.unsavedShape(id)`). The server handles messages side by
  side, so sent together the later one could arrive first.
- A refused write that nobody is waiting on (it was queued) is undone and
  shown in a banner in the panel.
- The leave guard and the tab-close warning count comment writes as unsaved
  changes too.

`Game` only
draws the pins (`setCommentPins()`) and reports clicks on them and on
shapes with the Comment tool as `comment-open` and `comment-new` events. It
reports shapes that are gone as `comment-missing`.

**@mentions** are stored by user id in `CommentMention`, one row per person
per comment, with `readAt`. Usernames aren't unique and may contain spaces,
so a mention is never parsed out of the text. The composer's @ list inserts
`@username` and records the id. On post, only people still named in the text
are sent. The panel highlights `@username` for each mentioned person, and
mentions of the reader stand out. A comment's mentions go with it when it is
deleted.

**Unread badge.** The Comment tool counts the reader's unread mentions:
`unread` from the load, plus mentions arriving live. Opening the panel counts
as seeing them: the threads are flagged "Mentions you" while it stays open,
and `POST .../mentions/read` clears them on the server, so the badge doesn't
come back on another device.

## Export

`exportFile(format)` in `Game` exports the selection, or the area of the
selected frames, or everything (`exportArea()`). It draws with the normal
drawing code (`drawExport()`), always at full detail: none of the zoomed-out
shortcuts apply.

- **PNG** is a 2x bitmap on the canvas background.
- **SVG** draws onto `SvgContext` (`draw/svgContext.ts`), a stand-in for
  `CanvasRenderingContext2D` that writes SVG. The output is vector paths and
  real text at 1 unit = 1px, with the Latin subsets of the fonts used
  inlined as data URLs. It implements only what the drawing code uses. If
  drawing code starts using another context method, add it there, or SVG
  export breaks. Clip, opacity and shadow on text go on a wrapping `<g>`.
  Images go in as `<image>` with their own bytes as a data URL
  (`svg.imageSources`, filled in before drawing).
- Every export waits for the pictures in it to load (`loadImages()`).
  `e2e/tests/canvas/svg-coverage.spec.ts` exports a board with every kind
  of shape both ways and compares the SVG with the PNG tile by tile. When
  you add a shape, kind, fill or decoration, add it to that board.
- **PDF** (`draw/pdf.ts`, no library) is one page the size of the area, at
  96 px to the inch, holding the 2x bitmap deflated: exact, but not vector.
- With one frame exported, its name goes in the file name.

## Data model: the shape `Payload`

Each shape is a JSON `Payload` stored whole in `Chat.message`, one row per shape:

```ts
interface Payload {
  id: string;                    // client-generated, stable for the shape's life
  function: "draw" | "erase" | "move";
  shape: RectProps | EllipseProps | LineProps | PencilProps | TextProps;
  color?: string;                // optional: old rows lack it
  strokeWidth?: number;          // optional: old rows lack it
  fill?: "none" | "solid" | "hatch" | "rough" | "scribble"; // rect and ellipse only; missing = none; "scribble" is retired and drawn as rough
  fillColor?: string;            // rect and ellipse only; missing = color
  z?: number;                    // stacking order, higher on top; missing = 0
  group?: string;                // shapes sharing one select and move as one; missing = ungrouped
  timestamp: number;
}
```

**Backward-compatibility rules.** The database holds shapes from every past
version.

- New fields on `Payload` or a shape must be **optional**, with a defined
  default when missing. For example, `LEGACY_STYLE` is `#FFFFFF` at `1.5` for
  unstyled shapes.
- Prefer extending an existing shape over adding a new `type`:
  - Connectors are `line` with `startBind` / `endBind` (shape ids). The stored
    coordinates are the last computed ones, so old clients draw a plain line.
    `render()` re-resolves every connector from its shapes, so remote and
    undo changes need no extra code; the client that sends a shape `move`
    also sends its connectors (`sendShapeMessage` does this). A missing
    shape leaves that end where it was.
  - Highlighter is `pencil` with `highlight: true`, so old clients draw a
    plain pencil line. Use `drawnWidth()` rather than `strokeWidth` wherever
    the drawn width matters (render, halo, hit-testing).
  - Arrow is `line` with `arrowEnd: true`, so old clients still draw a line
    instead of nothing.
  - Rounded rectangle, diamond and triangle are `rect` with
    `kind: "rounded" | "diamond" | "triangle"`. They share move, resize and
    sync code, and old clients draw a plain rectangle.
  - Sticky notes are `rect` with `kind: "sticky"`, a solid `fill` in the
    note colour, and their text in `label`. Old clients draw a filled
    rectangle with its label.
  - Frames are `rect` with `kind: "frame"`, `fill: "none"`, and their name
    in `label` (missing name: "Frame"). They always paint under other
    shapes, and their name sits above them (`labelBox()` is that strip).
    A shape is in a frame when its bounds lie wholly inside
    (`frameContents()`); it is not stored on the shape. Old clients draw a
    rectangle.
  - Images are `rect` with `kind: "image"` and `imageId`, with no style
    fields (`isFillable()` and `canHaveLabel()` leave them out). The
    picture is stretched to the box. Old clients draw an empty rectangle.
    See [Images](#images).
  - Groups are a shared `group` id on each member, not a container shape.
    Selecting any member selects all of them (`expandGroups()`). A copy,
    duplicate or paste gets fresh group ids, so it never joins the original's
    group.
  - Labels are `label?: string` on `rect` and `ellipse`, not a separate text
    shape, so they move, resize, undo and sync with the shape for free. Old
    clients just don't draw them. `labelBox()` is the area inside each
    outline; `labelLayout()` wraps to it and shrinks the font from
    `LABEL_SIZE` (20) to `LABEL_MIN_SIZE` (10) to fit. Clicking the words of
    an outline shape picks it (`labelHit()` in `isPointInShape`).
- Old rects can have a negative `width` or `height`. Read rect geometry through
  `normRect()`. New shapes are stored normalized.
- Never rename or remove a field that is already stored.
- Export (`exportPng()`) draws with `drawShape()` pointed at an offscreen
  canvas, so anything new that `drawShape()` draws is exported too. With only
  frames selected it exports exactly their area, clipped, without the frame
  itself.
- **Clipboard.** Copy writes `text/plain` JSON:
  `{ type: "draw.app/shapes", version: 1, shapes: Payload[] }`. Plain text
  works across tabs, rooms and browsers with no permission prompt. Paste
  treats it as untrusted input. `readClipboardShapes()` checks each shape's
  type and caps the paste at 2,000 shapes. Pasted shapes get new ids, with
  connector binds and groups remapped among them, and land centred on the
  pointer. Any other text becomes a text shape, capped at 10,000 characters.
  A paste must be sent as `function: "draw"`, set **after**
  `updateShapePosition()`, which marks a shape as a move.
- A move or restyle rewrites the stored row in place (debounced `updateMany`,
  keyed by room and shape id: the same id in two rooms mustn't cancel each
  other's save). It's echoed at once, and stored about 80ms later. It must copy **all** style fields, otherwise other viewers lose
  the style.
- Layer order is `z`. `Game` keeps `tempShapes` sorted by `z` (a stable sort
  in `render()`), so array order is paint order and hit-testing walks it from
  the end to find the top shape. Shapes without `z` count as 0 and keep their
  load order. New, duplicated and text shapes get `nextZ()`, one above the top.
  A remote `move` must copy `z` along with the style fields.

### Adding a tool: checklist

1. Add it to the `Tools` enum and the right `*_TOOLS` list in
   `components/canvas/tools.ts`, with a label, a lucide icon and a **unique**
   shortcut letter.
   - If it is drawn inside a box, make it a new `RectKind`. Then you only add
     its outline in `traceShape` and its hit-test in `isPointInShape`
     (`polygonOf` covers polygons).
2. Add the shape interface (or the optional field) in `draw/http.ts`.
3. In `Game.ts`, handle it in each of these:
   - mouse down, move and up
   - the preview draw
   - the final draw
   - hit-testing (select and erase)
   - bounds (selection halo and marquee)
   - move (offsets)
4. Make sure `applyStyleTo` and the move handler carry `color` and `strokeWidth`.
5. Update the shortcut table in [design-system.md](design-system.md#keyboard).
6. Check it with two browsers in the same room: draw, move, restyle, erase,
   undo and redo. Confirm the other viewer sees each step.

## HTTP API (`apps/http-backend`)

`src/index.ts` only sets the app up and mounts the routers in `src/routes/`:
`auth` (sign-up, sign-in, refresh, logout), `rooms` (create, join, list,
read, delete, leave), `comments` (comments, mentions) and `members` (the
owner's side: members, requests, codes, roles). The helpers are in
`http.ts` (`parse()`, `handle()`, `validationError()`), `access.ts`
(`requireRoom()`) and `limits.ts`. The erased-shape purge is `purge.ts`.

### Shape of an endpoint

- Wrap the handler in `handle(label, failure, fn)`. It logs anything thrown
  and answers `500` with `failure`; Express 4 doesn't catch async errors.
- Validate params, query and body with zod schemas from `packages/common`,
  through `parse(schema, value, res)`, **before** touching the database. It
  answers `400` via `validationError()` and returns null. Room ids must be
  positive integers that fit Postgres `INTEGER`, user ids uuids. Path params
  pass `bare` so the message reads "Invalid room ID", not "roomId: …".
- A route under `/room/:roomId` starts with `requireRoom(req, res)`, or
  `requireRoom(req, res, { owner: true })` for owner-only routes. It parses
  the id and checks access, answering `400`, `403` or `404` itself.
- Return errors as `{ message: string }` with a correct status:
  - `400` bad input
  - `401` not signed in
  - `403` signed in but not allowed
  - `404` not found
  - `409` conflict
  - `429` cooldown or rate limit, with a `Retry-After` header (seconds)
- `middleware` verifies the JWT **and** that the user still exists. Put it on
  every route except signup, signin, refresh and logout.

### Access rule

A user may read or write a room only if they are its **owner** or have a
`RoomParticipant` row with `status: "approved"`. Pending and denied users get
`403`. Owner-only routes answer anyone else, members included, with `404`.

The rule is written once, in `packages/db-config/src/access.ts`, and both
servers use it. Don't write it out again in a route or handler:

- `roomAccess(roomId, userId)`: `{ status, role, owner }`, or null for no
  access. `status` is `"approved"`, or `"pending"` for someone waiting.
- `memberOf(userId)`: the rule as a Prisma `Room` filter, for lists and
  lookups by slug.
- `membersOf(room)`: the set of user ids with access, from one load of a
  room (for checks over many users, like the live server's membership sync
  and @mention filtering).
- `roleOf()` / `storedRole()`: roles between the stored and the API names.

Approved members also have a **role**, `editor` or `viewer` (stored as
`RoomParticipant.role` `"member"` / `"viewer"`; the API only speaks
`editor`/`viewer`, through `roleOf()` / `storedRole()`). The owner is always
an editor. A room has two codes: `shareCode` asks to join as an editor,
`viewCode` as a viewer. Either way the owner approves, and can change the role
at any time. Viewers read everything but can't write shapes; they can still
send cursors, the laser and their viewport.

### Routes

| Method & path | Who | What |
| --- | --- | --- |
| `POST /signup`, `POST /signin` | anyone | Returns `{ token, username }` and sets the refresh cookie. Sign-in failures are always `401` "Wrong email or password". |
| `POST /refresh-token`, `POST /logout` | cookie | Rotate or clear the session |
| `POST /room` | user | Create a room (you become its owner) |
| `POST /rooms/import` | user | A shared local board: `{ name, shapes }` becomes a new room, all of it or nothing. Answers `201 { room: { id, slug, shareCode, viewCode } }`. Every shape must fit `ImportShape`; unknown fields are dropped. `400` bad board or over 5,000 shapes, `409` name taken, `413` over 5 MB, or 1 MB for one shape. It has its own body parser, after auth; every other route takes 100 KB. |
| `POST /room/join` | user | Request to join by share code or view code: creates a **pending** request with the code's `role` (also returned). Asking again with the other code while pending switches the role. If you were denied less than 10 minutes ago, returns `429`. |
| `GET /rooms` | user | Owned and joined rooms, with `status`, `role`, `pendingCount`, `memberCount`. Owners also get `shareCode` and `viewCode` (older rooms get a `viewCode` here on first read). |
| `GET /room/:roomId?before=&limit=` | member | Every stored row, erased ones included, newest first, a page at a time: `{ messages, next }`. Pass `next` as `before` for the following (older) page; `null` means that was the last. `limit` defaults to 1000, at most 5000. Tests and tools only; the canvas loads `/shapes`. |
| `GET /room/:roomId/shapes?after=&limit=` | member | The live shapes, oldest first, a page at a time: `{ shapes: string[], next }`. Pass `next` as `after` for the following page; `null` means that was the last. `limit` defaults to 1000, at most 5000. |
| `GET /room/:roomId/comments` | member | Every comment, oldest first (up to 5000): `{ comments, me: { id, owner } }`. Each comment is `{ id, shapeId, parentId, body, author: { id, username }, createdAt, resolved, resolvedBy, resolvedAt, mentions: { id, username }[] }`, the same shape the WebSocket sends. `me` says what the caller may delete. Also `people` (the owner and approved members: who can be @mentioned) and `unread` (ids of comments mentioning the caller that they haven't seen). |
| `POST /room/:roomId/mentions/read` | member | Body `{ commentIds?: string[] }`: marks the caller's mentions in those comments as seen (all of them in the room if left out). Returns `{ unread }`, what's still unseen. |
| `DELETE /room/:roomId/delete` | owner | Delete the room. Its shapes, members, comments and mentions go with it, by cascade. |
| `POST /room/:roomId/leave` | member or pending | Leave the room, or withdraw a request |
| `GET /room/:roomId/members` | owner | Pending and approved members, with `role` |
| `POST /room/:roomId/members/:userId/role` | owner | Body `{ role: "editor" \| "viewer" }`, for a pending or approved member. Open canvases switch within about 2s. `400` bad role, `404` not a member. |
| `POST /room/:roomId/requests/:userId/:decision` | owner | `decision` is `approve` or `deny` |
| `DELETE /room/:roomId/members/:userId` | owner | Remove a member (they are kicked live within about 2s) |
| `POST /room/:roomId/share-code/reset` | owner | Issue a new share code. Existing members keep access. |
| `POST /room/:roomId/view-code/reset` | owner | Issue a new view-only code. Existing members keep access. |
| `POST /room/:roomId/images` | editor | Body: the file's bytes (any `Content-Type`). Stores a picture and returns `201 { id, mime, width, height }`. The server reads the type and size from the bytes; only PNG, JPEG, GIF and WebP are taken (`415` otherwise, SVG included). `413` over 3 MB a file, 8192 px a side or 20 megapixels, or 50 MB a room. Viewers get `403`. |
| `PUT /room/:roomId/images/:imageId` | editor | The same, under the client's own id (a uuid), which is what the canvas uses. Safe to send again: if that id is already stored in this room it answers `200` with what's stored (the bytes sent are ignored); stored in another room, `409`. |
| `GET /room/:roomId/images/:imageId` | member | The bytes, typed as stored, `nosniff`, a sandboxing CSP, cached for a year (ids never change). `404` for an image of another room, or one not uploaded yet. `410` when a shape in the room has used that id for over an hour and the file never came. |
| `GET /chats/:slug` | member | The room's `{ id, slug }` by name. `404` for anyone else, since names can be guessed. |

CORS allows only listed origins, with credentials on. Set the list with
`CORS_ORIGINS` (comma-separated).

### Rate limits

In [`rateLimit.ts`](../apps/http-backend/src/rateLimit.ts). Over a limit the
route returns `429` with `Retry-After` and "Too many … Try again in N
minutes."

| Route | Limit | Counted per |
| --- | --- | --- |
| `POST /signin` | 20 per 15 min | IP |
| `POST /signin` failures | 5 per 15 min, then locked even for the right password | email (lowercased); a success resets it |
| `POST /signup` | 5 per hour | IP |
| `POST /refresh-token` | 60 per 15 min | IP |
| `POST /room/join` | 20 per 15 min | user |
| `POST /rooms/import` | 10 per hour, and 30 tries (refused ones too) per 15 min | user |
| `POST` / `PUT /room/:roomId/images…` | 60 per 15 min | user |
| **Every request** (`perIpLimit`, before body parsing) | 600 per minute | IP |
| **New WebSocket connections** (`allowConnect` in the WS server, before the upgrade) | 60 per minute (refused with `429`) | IP |

The last two only stop floods. They're high on purpose: one IP is often
many people (a household, an office, a classroom), and two browsers testing
together, reloads and reconnects come nowhere near them. A busy board makes a
few dozen requests a minute. Per-user limits stay the real guard; each
account may also hold at most 20 open sockets. Outside production, this
machine (loopback) is exempt from both, since every local browser, the e2e
suite and the load test share it; `ip-limits.spec.ts` claims client IPs with
`X-Forwarded-For` (`req(…, ip)`, `connect(token, ip)`) to test them.

- Counters are **in memory, per process**: a restart clears them and two
  instances don't share them. Move them to Redis or Postgres before running
  more than one HTTP server.
- The client IP is `req.ip`. Behind a reverse proxy, set `TRUST_PROXY` to the
  number of proxy hops (e.g. `1`) so `X-Forwarded-For` is used. Without a
  proxy, leave it unset: otherwise clients pick their own IP and dodge the
  per-IP limits. The WS server reads `TRUST_PROXY` the same way
  (`clientIp()` in its `limits.ts`): a hop count, `true` or unset, but not an
  address list. Set it on **both** servers: a WS server behind Caddy without
  it sees every visitor as Caddy, and they all share one limit.

## WebSocket protocol (`apps/ws-backend`)

The server's code, in `src/`: `session.ts` (one connection: the token,
`subscribe`, `unsubscribe`, passing every other message on, and the cleanup
when it closes), `rooms.ts` (who's connected where, presenters, and the send
helpers), `relay.ts` (messages relayed and never stored: cursors, presence,
views, presenting, lasers, `image-ready`, `follow`), `shapes.ts` (`chat`:
shape writes), `comments.ts`, `membership.ts` (the 2s membership sync),
`heartbeat.ts` and `limits.ts` (rate limits, size caps). A new message type
goes in the module it belongs to, and gets one line in `session.ts`.

**Two servers, one room logic.** The modules above never touch a socket
library: they use `Sock` (`socket.ts`): `send`, `close`, `open`, and room
broadcasts (`join`, `leave`, `publish`). Two entries provide it:

- `index.ts`: Node with the `ws` library, what `pnpm dev` and production
  run. A room broadcast is a loop over the room's sockets; `heartbeat.ts`
  pings and drops dead ones.
- `bun.ts`: Bun's own WebSocket server (`pnpm --filter ws-backend
  start:bun`; `dev:bun` reloads on changes). A room is a Bun topic, so one
  `publish` reaches the whole room natively; Bun's `idleTimeout` with
  `sendPings` does the heartbeat's job. It runs the TypeScript as is.
  `tsconfig.bun.json` type-checks it (`check-types`); the Node build leaves
  it out.

Send to a room with `toRoom`/`toRoomRaw` (everyone, the sender included) or
`relayToRoom` (everyone else), never with a loop of your own: on Bun those
are one native publish. Both servers take `WS_PORT` (default 8080). The
whole e2e suite passes on either.

**Load test:** `node bench/run.mjs` in `apps/ws-backend`, with the dev
stack up (it needs the HTTP API and Postgres). It starts each server
variant on port 8090 in turn, connects `--rooms` × `--per-room` clients
from `--workers` processes, and measures cursor relay latency (at 10, 25
and 50 updates per second per client), draw confirmation latency, and the
server's CPU and memory. Its accounts are test accounts: run the e2e
suite (or its teardown) afterwards to delete them. Results go to
`.bench/` (git-ignored). To compare with an older version, build it and
copy its `dist` to `.bench/baseline`.

**k6:** [`loadtest/k6/`](../loadtest/k6/README.md) points k6 at a running
stack. `ws-draw.js` runs rooms of clients drawing and moving cursors, and
measures draw confirmation, unconfirmed (dropped) draws and cursor relay.
`http-shapes.js` opens boards seeded by `seed-shapes.mjs` (1k to 50k shapes)
through `GET /room/:id/shapes`. `cleanup.mjs` deletes its accounts. Don't run
either against production.

- **Connecting:** `ws://localhost:8080?token=<access JWT>`. An invalid or
  missing token closes the connection immediately.
- **Messages:** every message is JSON with a `type`. Malformed frames are
  ignored, because the handler is wrapped in try/catch so a bad frame never
  crashes the server. Each socket also has an `error` listener: without one,
  a bad frame is an unhandled error and takes the process down.
- **Limits:**
  - A frame over **1 MB** closes the socket with code 1009.
  - At most **20** open sockets per user; extra ones close with 1008.
  - At most **60 new connections a minute per IP**, refused with `429`
    before the upgrade (see [Rate limits](#rate-limits)).
  - Per socket, messages are token buckets and the extra ones are dropped
    silently, never queued:
    - all messages: a burst of 5000, refilled at 2000/s (dragging a big
      selection sends one `move` per shape per frame);
    - `chat` messages that write a row (everything but `move`): a burst of
      1000, refilled at 50/s.

### Client to server

| `type` | Fields | Notes |
| --- | --- | --- |
| `subscribe` | `roomId` | Gated: owner or approved, then `subscribed`. Pending: `subscribe-pending`. Otherwise `subscribe-error`. |
| `unsubscribe` | `roomId` | |
| `chat` | `roomId`, `message` (a JSON string of a `Payload`) | Only into rooms this connection is subscribed to **as an editor**; a viewer's is dropped silently. `function` is `draw`, `move`, `erase` or `un-erase`. |
| `cursor` | `roomId`, `x`, `y` | World coordinates, throttled to 40ms by the client |
| `cursor-leave` | `roomId` | The pointer left the canvas. Hides the cursor only; the person stays in the presence list. |
| `presence-request` | `roomId` | Answered with `presence`, then `presenter` if someone is presenting. The canvas sends it once it's listening, because it mounts after `subscribed`. |
| `ping` | none | Answered with `pong`. The client sends one every 5s and treats 12s of silence as a dead link: on bad wifi a socket can go quiet without ever closing. |
| `viewport` | `roomId`, `x`, `y`, `scale`, `width`, `height` | This client's view (the `current` transform and canvas size), sent when it changes, at most every 100ms. Validated, kept per connection for `presence`, **relayed only, never stored**. |
| `comment` | `roomId`, `id`, `op`, and per op: `add` `body`, then `shapeId` (a new thread) or `parentId` (a reply), and optionally `mentions` (user ids, at most 20); `resolve` `resolved: boolean`; `delete` | Comments. Any subscribed connection, **viewers included**: commenting doesn't change the drawing. `id` is client-made: a re-sent `add` is stored once and confirmed again. `body` is trimmed, 1 to 2000 characters. A thread's `shapeId` must be a shape of the room (erased counts: undo brings it back); a reply's parent must be a root comment in the room, and the reply takes its shape. `mentions` keeps only members of the room other than the author; anything else is dropped quietly. Resolve and reopen apply to roots, by anyone. Delete only by the author or the room's owner; a root takes its replies. Counts against the write limit. |
| `present` | `roomId`, `frameId` (a string up to 100 chars, or `null`) | Presenting to the room: a frame id starts, or moves to that frame; `null` stops. Any subscribed connection, **viewers included** (it changes nothing). One presenter per room: a new one takes over. A stop from anyone but the presenter is ignored. Held in memory, **never stored**; it ends when the presenter stops, unsubscribes, is removed or drops. A presenter who reconnects sends it again. |
| `watching` | `roomId`, `on` (boolean) | Following the room's presentation (`true`) or stepped out (`false`). Any subscribed connection but the presenter's, viewers included. The client sends it when it hears of a presentation (or of a new presenter) and when it steps out or back in, and again after a rejoin. Kept with the presentation, in memory only; a change goes to the presenter as `audience`. |
| `follow` | `roomId`, `connId` (a string up to 100 chars, or `null`) | Following that connection's view; `null` stops. Any subscribed connection, viewers included. Only someone else in the room counts; anything else is taken as `null`. The client sends it when the person it follows changes (Stop, `Esc`, moving the view themselves). Not after a rejoin: following ends with the old connection. In memory only; a change goes to those it concerns as `followers`. |
| `image-ready` | `roomId`, `imageId` (a string) | Our upload of that picture is stored. Relayed to the room's other connections as is, never stored; they load the picture now if they were waiting for it. |
| `laser` | `roomId`, `points: {x, y, start?}[]` | Laser pointer. Batched every 30ms by the client; 1 to 64 points, finite numbers, at most one message per 15ms, otherwise dropped. **Relayed only, never stored.** `start` begins a new stroke. |

### Server to client

| `type` | Meaning |
| --- | --- |
| `subscribed` | You're in, with your `role` (`editor` or `viewer`). Load history and start drawing (or looking). |
| `role` | The owner changed your `role` in `roomId`. Switch the canvas to or from read-only. |
| `subscribe-pending` | Waiting for the owner. Show the waiting screen and stay connected. |
| `subscribe-error` | Not allowed, or declined (`message` says which) |
| `broadcasted` | A shape change, to everyone in the room **including the sender**, after it's stored. `message` is exactly the text the sender sent: that's its confirmation, so never rebuild it. A `draw` whose id is already stored (and not erased) is a re-send: it's confirmed to the sender only and not stored again. An `un-erase` also carries `stored`, the restored shape; if the row was purged and the message carries the shape, it is stored again and `stored` is that new row (`function: "draw"`). Writes with no shape id or an unknown `function` are dropped, not stored. |
| `pong` | Reply to `ping` |
| `cursor` / `cursor-leave` | Someone else's cursor (`connId`, `username`) |
| `presence` | Everyone else in the room: `users: {connId, userId, username, viewport}[]` |
| `presence-join` / `presence-leave` | Someone subscribed / left (unsubscribe, close, or removal). `presence-join` repeats when their name finishes loading, so clients upsert by `connId`. |
| `viewport` | Someone's view (`connId` and the fields above), for following |
| `laser` | Someone else's laser points (`connId`, `userId`, `points`) |
| `presenter` | Who's presenting in `roomId` now: `presenter: {connId, userId, username, frameId, self}` or `null`. To everyone in the room on each change (`self` is true for the presenter), and to a joiner after `presence`. Clients follow along on a new presenter, and go back to the board on `null`. |
| `audience` | To the presenter only: `following` and `away` (stepped out), each `{connId, username}[]` by name. Sent when a presentation starts (both empty), when someone says `watching` and it changed, and when someone in either list leaves. Someone who hasn't answered yet is in neither. |
| `followers` | To one connection: `users`, who follows its view now, `{connId, username}[]` by name. Sent to both sides of a `follow` change (the old leader and the new), and when a follower leaves. |
| `comment` | A comment was stored or changed (add, resolve, reopen), as `comment` in the HTTP shape. To everyone in the room, **the sender included**: that's its confirmation. Upsert by `id`. |
| `comment-deleted` | `id` was deleted, with its replies if it was a root. To everyone, the sender included. |
| `comment-error` | To the sender only: `id` and a `message` to show (empty body, not your comment, gone, ...). |
| `join-requests` | Owner only: the current pending list for the room, each with the `role` asked for |
| `access-revoked` | You were removed. The socket then closes with code **4003**. |

### Dead connections

Both ends check. The client pings (above) and reconnects with backoff (0.5s
doubling to 10s, at once when the browser comes back online). The server
sends a protocol ping every 15s and terminates sockets that didn't answer
the previous one, so someone whose wifi vanished leaves the room (and
everyone's presence list) within 30s rather than when TCP gives up.

### Membership sync

The HTTP and WS servers don't talk to each other directly. They share the
database. Every **2s** the WS server re-reads the memberships for the rooms
it has open and:

- **admits** waiting connections whose request was approved;
- sends `subscribe-error` to the ones that were denied;
- **revokes** removed members (close code 4003);
- sends `role` to connections whose role changed, and applies it to writes;
- pushes `join-requests` to owners when the pending list changes.

So any membership change made over HTTP reaches open canvases within about
2s, with no extra wiring. Keep it that way: don't make the HTTP server call
the WS server.

## Images

Pictures are rows in the `Image` table (bytes in Postgres, so backups carry
them), cascading with their room. A shape points at one by `imageId`. Copies
of a shape share it.

- **Adding** (`addImages()` in `Game`): paste an image (`onPaste`), or drop
  files on the canvas (`onDrop`; other files are refused, never opened).
  At most 10 at once. Each is read with `createImageBitmap`. Over 2560 px a
  side, over 1 MB, or not a type the server keeps (BMP, say), it is shrunk
  and re-encoded as WebP first. It is uploaded, then placed as one undo
  step at the pointer, at its on-screen size (pixels / `devicePixelRatio`),
  shrunk to 60% of the view.
- **Uploading** (`queueUpload()` / `flushUploads()`): nothing waits on the
  network. The picture gets a client-made id (`crypto.randomUUID()`), shows
  from memory, and its shape goes out through the shape outbox like any
  other, while the bytes wait in `uploads` and go one at a time by `PUT`.
  Offline, they wait for the browser's `online` event (or a rejoin); no
  answer, a 5xx or a 429 is retried with backoff (up to 30s apart, or the
  server's `Retry-After`). A refusal (any other 4xx) takes the picture's
  shapes off the board and out of the undo history (`dropImage()`), and
  shows the server's message in the "Images" notice. Uploads still waiting
  count in `unsaved`, so they hold "Everything's saved" and the leave and
  close warnings. A stored upload sends `image-ready` to the room.
- **Showing:** `imageEntry(id)` fetches each picture once per canvas, as a
  blob through `authedRequest`, and keeps the bitmap. Until it loads (or if
  it can't), a dashed placeholder says so. A `404` (or no answer) means the
  upload isn't there yet: the entry is `waiting`, tried again with backoff
  (2s, doubling, up to a minute), and at once on `image-ready`. A `410`
  means it never will be (the uploader left first): "Image unavailable",
  and no more looking.
- **Copying across rooms:** clipboard JSON carries `room`. Pasted in another
  room, each image is fetched from the old room (since an image is only
  served to its own room's members), given a new id and queued for upload
  here, then the shapes are pasted.
- **Copying out:** `Ctrl/⌘+C` also writes a PNG of the selection (the PNG
  export) with the async Clipboard API, next to our JSON as `text/plain`, so
  a copy pastes as a picture into other apps. Where the browser refuses,
  only the text is copied. Pasting on a board still reads the JSON first.
- **Never arrived:** a picture's shape is saved before its file, so a
  shape can outlive an upload that never happened (the tab closed while
  offline). Each hourly run first calls `erase_orphan_image_shapes(cutoff)`
  (an hour, `IMAGE_ARRIVAL_MS`), which erases picture shapes over an hour
  old with no image of that id in their room. They then go with the other
  erased shapes. An uploader still retrying after an hour loses the shape.
- **Clean-up:** after the shape purge, each hourly run calls
  `purge_unused_images(cutoff)`, which deletes images over a day old that
  no row in their room mentions. That covers uploads never placed, and
  images whose shapes were purged. An erased shape still holds its image
  until the shape itself is purged.

## Erased shapes

An erase only marks the row (`erased = true`), so undo can restore it with
`un-erase`. Each hourly run of the HTTP server calls the SQL function
`purge_erased_shapes(cutoff)`, defined in a migration. It deletes rows
erased more than a day ago (`ERASED_KEEP_MS`), and in the same statement any
comment on a purged shape (and its mentions), unless the room still holds a
live row with that shape id.

Undo can still come after the purge. So the client sends the whole shape in
an `un-erase`, and the server stores it again as a `draw` when there is no
row left to restore. An `un-erase` with only an id (from an older client)
restores nothing then.

## Database and migrations

- The schema is [`packages/db-config/prisma/schema.prisma`](../packages/db-config/prisma/schema.prisma).
- Create a migration with
  `cd packages/db-config && npx prisma migrate dev --name <snake_case>`.
  Commit the generated folder.
- Migrations must be **additive and safe on existing data**:
  - New columns get a default or are nullable. For example,
    `RoomParticipant.status` defaults to `"approved"`, so existing members kept
    access.
  - No destructive renames. Add a new column, backfill it, and drop the old
    one in a later release.
- `pnpm dev:local` runs `prisma migrate deploy` on every start.
- **Deletes cascade in the schema** (`onDelete: Cascade`). A room takes its
  participants, shapes (`Chat`), comments and their mentions. A comment
  takes its replies (`Comment.parent`) and its mentions. Delete the parent
  row and let the database do the rest; don't list related tables in code.
  A new table that belongs to a room or a comment gets a relation with
  `onDelete: Cascade`. Relations to `User` don't cascade: deleting an
  account must not quietly take other people's rooms with it.

## Security rules

These were all real holes once, so keep them closed:

- Never return a room's `shareCode` or `viewCode` to anyone but its owner.
  Members never receive them.
- Viewers never write: the WS `chat` handler checks the connection's role for
  that room, not just the subscription. Hiding tools in the UI is not the
  check.
- Every read **and** write path checks membership: HTTP routes, WS `subscribe`,
  **and** WS `chat`.
- Never trust ids from the client for authorization. Use `req.userId` or the
  socket's verified user.
- Validate and type-check every WS field before use.
- Anything anonymous or guessable is rate-limited (see
  [Rate limits](#rate-limits)). A new endpoint that checks a secret (a
  password, a code) needs a limiter too.
- Sign-in never says whether an email exists: unknown email and wrong
  password get the same `401` and both run a bcrypt compare
  (`burnPasswordCheck`), so timing doesn't tell them apart either.
- Passwords are 6 to 72 characters: bcrypt ignores anything past 72 bytes.
  Hash with the async `hashPassword` / `checkPassword`, never the sync bcrypt
  calls, which block every other request.
- Share codes come from `crypto.randomInt`, never `Math.random`.
- Never log request bodies or user rows: they hold passwords and hashes.

### Tokens

- `JWT_SECRET` is required, at least 32 characters, and the same for both
  servers. They refuse to start without it, and there is no fallback.
- Tokens are HS256 only and carry a `typ` claim:
  - `verifyAccessToken`: API requests and WebSocket connections.
  - `verifyRefreshToken`: `/refresh-token` only.
  - Never verify a token without saying which kind you expect.
- Turborepo runs in strict env mode, which **drops undeclared env vars**. Any
  runtime variable a server reads must be listed in `globalPassThroughEnv` in
  `turbo.json`, otherwise it is silently `undefined` under `turbo run`.

## Testing (`e2e/`)

End-to-end tests with Playwright, run against the stack from `pnpm dev:local`.
They don't start servers themselves; a global setup stops the run with a
clear message if web, the HTTP API or Postgres isn't up.

```sh
pnpm dev:local                              # in another terminal
npx playwright install chromium firefox     # once per machine (run inside e2e/)
pnpm test:e2e                               # everything, 3 workers, ~3 min
pnpm test:e2e --project=chromium            # skip the Firefox smoke run
pnpm test:e2e tests/canvas/text.spec.ts     # one file; any Playwright flag works
pnpm test:e2e --ui                          # watch and debug
```

**CI** (`.github/workflows/ci.yml`) runs on every push to `main` and every
pull request, in two jobs:

- **Build and type-check:** the production build of everything but `docs`
  (the servers have no `check-types` script; their `tsc` build checks them),
  then `pnpm check-types`.
- **End-to-end tests:** `pnpm dev:local` exactly as on a dev machine (it
  makes its own `.env.dev`; `DATABASE_URL` is set for the compose
  database), the pages warmed up, then `pnpm test:e2e` with `CI=true`: one
  worker, one retry, about 7 minutes. On failure, the Playwright traces and
  the stack's log are kept as the `e2e-report` artifact for a week.
- **Publish the test report** (pushes to `main` only): the HTML report from
  the e2e job, pass or fail, goes to GitHub Pages at
  <https://alpranjal28.github.io/mspaint/>. It only ever contains throwaway
  accounts from the runner's own database. Needs Pages set to "GitHub
  Actions" in the repo settings.

A new server env var a test relies on goes in the workflow too, as well as
in `turbo.json`.

**Browsers.** Every test runs in Chromium. The smoke set (`SMOKE` in
`playwright.config.ts`: sign-in and the core canvas features) also runs in
Firefox. WebKit isn't in the run yet: it needs the Playwright Ubuntu
dependencies, so try it in CI or the Playwright Docker image first.

- `tests/a11y/`: axe-core checks (WCAG 2.2 A and AA) on every page. Any
  violation fails. The first audit's four (contrast of the primary button and
  faint text, the copy-code buttons' names, the toolbar's 16px menu arrows)
  are fixed, so `KNOWN_ISSUES` is empty. To accept one for a while, add it
  there with the reason; a last test fails once it's fixed, so the list stays
  honest.
- `tests/api/`: HTTP and WebSocket behaviour without a browser: tokens
  (`auth`), join approval and removal (`approval`), what an outsider
  can't do (`isolation`), and the HTTP and WebSocket limits (`rate-limits`).
- `tests/pwa/`: installing, and opening offline. `offline.spec.ts` needs a
  production build and skips itself without `E2E_PRODUCTION=1`; CI builds one
  after the main run. By hand, with the API running and the dev server
  stopped: build `web` with `NEXT_PUBLIC_HTTP_BACKEND_URL` and
  `NEXT_PUBLIC_WS_BACKEND_URL` set to the local servers, `pnpm --filter web
  start` (port 3100), then `E2E_PRODUCTION=1
  E2E_WEB_URL=http://localhost:3100 pnpm test:e2e tests/pwa`.
- `tests/canvas/`: one spec per canvas feature, each a single test whose
  `test.step`s run in order.
- `lib/api.ts`: `signup()`, `createRoom()`, `req()`, and `connect()` for a
  WebSocket that records what it receives. `req()` sends a random
  `X-Forwarded-For` each time, so tests never share a per-IP limit; pass an
  `ip` (from `randomIp()`) to reuse one. Hitting the API with plain `curl`
  counts against your real localhost IP.
- `lib/db.ts`: reads and writes the dev database via `docker exec psql`.
  `storedShapes(roomId)` returns what's saved; `insertStoredShape()` saves
  old-format data for back-compat tests.
- `lib/canvas.ts`: `newCanvas(page, { toolLock, gridSnap })` makes an owner
  and a room, signs the browser context in and opens the canvas. Other pages
  in the same context (a "viewer" tab) are signed in too. Also `drag()`,
  `stroke()`, `pixel()`, `button()`, `isPressed()`, and `settled()`.

**Waiting for the board.** The canvas element carries its state, for tests
and nothing else:

| Attribute | Meaning |
| --- | --- |
| `data-loaded="1"` | The stored shapes are loaded and drawn. |
| `data-moving="1"` | The camera is still easing (zoom, fit, pan, following). Gone once it lands. |
| `data-queued="1"` | A draw is queued for the next frame (shapes arrived from others). |
| `data-unsaved` | How many of your changes the server hasn't confirmed yet. `"0"` when none. |

`settled(page)` waits for all of them: loaded, still, drawn, nothing unconfirmed.
`gotoCanvas()`, `drag()` and `stroke()` end with it, so most tests never
call it. Call it after a zoom key, Fit or Undo, and before checking that
something did **not** happen (a viewer's drag, a tap that shouldn't draw).
Pass `{ saved: false }` when the page is offline on purpose, since its
changes stay unconfirmed. To `drag()`, pass the same option.

Confirmed isn't always stored. Draws and erases are written before the
echo, but moves and style changes are written about 80ms after it, so
check those in the database with `expect.poll`.

**Rules for writing tests:**

- Make your own accounts and rooms with the helpers. Every account uses the
  `@e2e.mspaint.test` email domain, and global teardown deletes all of them
  (with their rooms and shapes) after each run. Never point the tests at a
  database you care about.
- Don't wait for a fixed time when something can be watched: `settled()`,
  `toBeFocused()`, `expect.poll`. Fixed waits are only for proving that
  nothing arrives (a message never relayed, a style change never written),
  and there wait past the ~80ms save delay.
- Saves are debounced on the server. Check the database with `expect.poll`,
  not a single read, unless you're checking that something did **not**
  happen.
- On a fresh canvas, screen and world coordinates are the same, so you can
  click where you drew. Hand panning and Re-center shift them (Re-center
  also eases the zoom), so measure an offset after either.
- Before checking pixels, call `parkPointer(page)`: your own live cursor is
  drawn on the other user's canvas, and its label can sit on the pixel.
- Pass `{ toolLock: true }` when a test draws several shapes in a row with
  one tool. By default the app switches to Select after each shape.
- The text editor takes focus just after it opens: `await
  expect(editor).toBeFocused()` before typing into it.
- Finish canvas tests with `expect(errors).toEqual([])` from `trackErrors(page)`.

## Git

- Commits are short, lowercase summaries of the change, for example
  `room gating` or `security loopholes patch`.
- Don't commit `.env` files or test accounts.
- A schema change and its migration go in the same commit.
