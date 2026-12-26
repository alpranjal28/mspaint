# Design system: "Sketchbook"

draw.app looks like a sketchbook on a desk: warm paper, soft-black ink, hard
offset shadows, and a few bright paint pots. The drawing canvas is the
exception: it has its own dark (default) and light themes.

All of this lives in two files. Change those first and the rest follows:

- [`apps/web/tailwind.config.ts`](../apps/web/tailwind.config.ts) holds the tokens.
- [`apps/web/app/globals.css`](../apps/web/app/globals.css) holds the component classes.

**Rule:** use only tokens. No raw hex values, `gray-*`, `blue-*` and the like
in components. The canvas palette is the one exception (see
[Canvas](#canvas-dark-or-light)).

---

## Tokens

### Color

| Token | Value | Use for |
| --- | --- | --- |
| `paper` | `#F5F0E6` | Page background |
| `paper-deep` | `#ECE4D4` | Recessed areas, hover on paper |
| `paper-card` | `#FFFDF8` | Cards, inputs, secondary buttons |
| `ink` | `#1B1A1F` | Text, borders, shadows |
| `ink-soft` | `#4A4752` | Secondary text |
| `ink-faint` | `#6E6976` | Hints, empty states, placeholder copy (4.7:1 on paper) |
| `slate-canvas` | `#17161B` | Pictures of the canvas on paper pages (always dark) |
| `board`, `panel`, `chalk`, `mark-*`, `shade` | by theme | The canvas and what floats on it: see [Canvas](#canvas-dark-or-light) |
| `vermilion` / `-dark` / `-deep` / `-light` | `#F0532D` / `#B8341A` / `#9A2B15` / `#FDE3DA` | Primary action, emphasis, errors |
| `cobalt` / `-light` | `#2F5BFF` / `#DCE4FF` | Focus ring, links to info |
| `sun` / `-light` | `#FFC53D` / `#FFF1CC` | Highlights, active tool, pending/attention |
| `mint` / `-light` | `#1FB58F` / `#D5F4EB` | Success, "live", approved |

What each color means:

- **Vermilion** is for the one main action on a screen, and for errors.
  Error text uses `text-vermilion-dark` and error boxes use `bg-vermilion-light`.
- **Sun** means "look here": text selection, the active tool, pending join
  requests, tape decorations.
- **Mint** means success or live.
- **Cobalt** is mainly the keyboard focus ring.
- **Ink** is the default for everything structural.

### Typography

Fonts load in [`app/layout.tsx`](../apps/web/app/layout.tsx) through `next/font`
and are exposed as CSS variables.

| Class | Font | Use for |
| --- | --- | --- |
| `font-display` | Instrument Serif | Headlines and modal or card titles. Large sizes only (`text-3xl`+). Use `<em className="text-vermilion">` for one emphasized word. |
| `font-sans` (default) | Inter | Body text and UI |
| `font-mono` | JetBrains Mono | Share codes, keyboard shortcuts, eyebrows |
| `font-hand` | Caveat 600 | Sticky-note text on the canvas, nothing else |

Headline pattern: `font-display text-6xl leading-[0.95] tracking-tight`.

### Shadows, borders, radius

- **Shadows** are hard offset ink shadows, never blurred ones:
  - `shadow-hard-sm` (2px): buttons and focused fields.
  - `shadow-hard` (4px): cards.
  - `shadow-hard-lg` (8px): hero and featured cards.
- **Borders:** `border-2 border-ink` on anything you can touch or that is a container.
- **Radius:**
  - `rounded-xl`: buttons and fields.
  - `rounded-2xl`: cards, modals and canvas panels.
  - `rounded-full`: dots and swatches.

### Backgrounds

- `bg-dots`: paper with an ink dot grid (22px). The default for full pages.
- `bg-dots-board`: the canvas dot grid (24px), in its theme. Also for its
  loading and waiting screens.
- `bg-dots-dark`: always dark, for pictures of the canvas on paper pages.

### Motion

- `animate-rise` (0.5s fade and slide up): cards and panels on first appearance.
- `animate-draw` (1.6s stroke draw): decorative SVG scribbles.
- Buttons press in on `:active` with a translate that eats the shadow. They
  never scale.
- Keep motion short and once-only. Nothing loops except spinners.

---

## Component classes

Defined in `globals.css` under `@layer components`. Compose them with
utilities; don't re-create them.

| Class | What it is |
| --- | --- |
| `.btn` | Base: `rounded-xl border-2 border-ink`, flex with gap, press-in on active, disabled at 50% opacity. You rarely use it alone. |
| `.btn-primary` | `vermilion-dark` fill (hover `-deep`), white text, `shadow-hard-sm`. At most **one per view**. |
| `.btn-secondary` | `paper-card` fill, hover `sun-light`. The default for other actions. |
| `.btn-ghost` | No border or shadow; hover tint. For Cancel, Keep, and header links. |
| `.btn-danger` | Ink fill, hover `vermilion-dark`. For destructive confirms only. |
| `.btn-lg` | Larger padding and text, for hero or form submit. |
| `.card` | `rounded-2xl border-2 border-ink bg-paper-card shadow-hard` |
| `.field-label` | Label above an input |
| `.field` | Text input; on focus it gets `shadow-hard-sm` |
| `.field-error` | Add next to `.field` when invalid (vermilion border) |
| `.eyebrow` | Mono, xs, uppercase, wide tracking. Section labels above titles. |

Shared React components live in [`apps/web/components/ui/`](../apps/web/components/ui/):

- `Logo`: always use it, don't hand-draw the wordmark.
- `PageLoader` (full-screen) and `Spinner` (inline, inherits `currentColor`).
- `Modal`: closes on Escape and backdrop click, has `role="dialog"`, and
  takes a `title`.

---

## Patterns

### Page shell (paper pages)

```tsx
<div className="bg-dots min-h-screen">
  <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-6">
    <Logo /> {/* right side: btn-ghost or btn-secondary */}
  </header>
  <main className="mx-auto max-w-6xl px-6 pb-16">…</main>
</div>
```

Content width is `max-w-6xl` with `px-6`, and forms are `max-w-md`.

### Forms

- Use `react-hook-form` with a zod schema that **mirrors the backend schema**
  in `packages/common`, so the form never accepts what the API rejects.
- Each field is a `.field-label`, then a `.field`, then the error in
  `mt-1.5 text-sm font-medium text-vermilion-dark`.
- Password fields have an eye button inside the field, on the right
  (`pr-12` on the `.field`): Eye shows the password, EyeOff hides it again.
  It's `type="button"` with `aria-label` "Show password" / "Hide password"
  and `aria-pressed`, in `text-ink-soft`, `text-ink` on hover.
- Show server errors in a `role="alert"` box:
  `rounded-xl border-2 border-vermilion bg-vermilion-light px-4 py-3 text-sm font-medium text-vermilion-dark`.
- The submit button shows `<Spinner />` plus a present-tense label
  ("Signing in") while busy, and is `disabled`.
- Set `autoComplete` on every input and `noValidate` on the form (zod validates).

### Destructive actions: two-step inline confirm

Don't use `window.confirm`. Swap the trigger for a `btn-danger` button and a
`btn-ghost` button in place, for example "Remove" with "Keep", or "Reset"
with "Cancel". Say what will happen in a one-line hint underneath. See
[`RoomMembers.tsx`](../apps/web/components/RoomMembers.tsx).

### Lists and rows

- Plain lists use `divide-y-2 divide-ink/10`.
- A row that needs attention (a pending request) is a bordered pill:
  `rounded-xl border-2 border-ink bg-sun-light px-3 py-2`.
- Icon-only buttons need an `aria-label` and a `title`. Destructive ones
  should be muted until hovered:
  `text-ink-faint hover:bg-vermilion-light hover:text-vermilion-dark`.

### Counts and badges

A small rounded-full ink-bordered pill. Use `bg-sun` for "needs action",
such as a pending request count.

### States

Every async view has all four states. Don't ship a view that only handles
success.

| State | Paper pages | Canvas |
| --- | --- | --- |
| Loading | `<PageLoader />` or `<Spinner />` in place | `bg-dots-board` screen with the spinner and a short line |
| Empty | Friendly line in `text-ink-faint`, plus the next action | n/a |
| Error | `role="alert"` vermilion box or text | Card with a reason and a way back |
| Waiting / denied / removed | n/a | Full-screen card ([`LoadingCanvas.tsx`](../apps/web/components/LoadingCanvas.tsx)) |

---

## Canvas (dark or light)

The canvas and its loading screens have a theme: **Dark** (the default),
**Light** or **System** (the device's setting, followed live). It's picked from
the sun/moon button in the action bar (beside the navigation tools on phones)
and remembered per browser (`mspaint:theme`). Every other page is always paper.

`<html data-board="light">` switches the variables in `globals.css`. A script
in `<head>` sets it before the first paint; `src/lib/theme.ts` keeps it.

| Token | Dark | Light | Use for |
| --- | --- | --- | --- |
| `board` | `#17161B` | paper | The canvas background (`bg-dots-board`) |
| `panel` | `#222128` | paper-card | Floating toolbars, menus, panels |
| `chalk` | white | ink | Text, icons, borders, hover tints (`chalk/10`) |
| `chalk-soft`, `chalk-faint` | 60%, 52% | 72%, 66% | Secondary and faint text (4.5:1 in both) |
| `mark-sun`, `-mint`, `-vermilion` | the paint pots | darker | Accent text, icons and rings on a panel |
| `shade` | black 40% | ink 16% | `shadow-shade` under anything floating |

- On the canvas never use `white/…`, `black/…` or `text-sun`: they only work
  on dark. `bg-sun text-ink` and white on `vermilion-dark` work on both.
- Check new chrome in both themes; the a11y specs audit both.

- **Toolbars and panels:** reuse the `PANEL` constant in
  [`canvas/styles.ts`](../apps/web/components/canvas/styles.ts) and don't restyle it:
  `rounded-2xl border border-chalk/10 bg-panel/95 p-1.5 shadow-2xl shadow-shade backdrop-blur`.
- **Tool buttons:**
  - Idle: `text-chalk/70`, hover `bg-chalk/10`.
  - **Active:** `bg-sun text-ink`.
  - Every tool has a single-letter shortcut, shown in its tooltip and set as
    `aria-keyshortcuts`; active state uses `aria-pressed`.
- **Tool families share a slot:** Lines (Line, Arrow), Pens (Pencil,
  Highlighter), and the less-used shapes (Rounded, Diamond, Triangle) in the
  third shape slot, after Rectangle and Ellipse, which keep their own buttons.
  The slot shows the family's last-used tool, remembered per browser
  (`mspaint:tool-picks`), and one click picks it. Its chevron ("More
  shapes"), or a second click on the active slot, opens a menu listing the
  family with each shortcut. Arrow keys move through the menu, `Enter` picks
  and `Esc` closes. The menu is rendered in a portal, because the bar scrolls
  sideways and would clip it. Shortcuts pick any tool directly, and the slot
  follows. Put a new tool in a family when it is a variant of one already
  there. Keep a tool on its own when it's used all the time.
- **Top bar lanes (sm and up):** Rooms button on the left, tools in their
  own lane (`left-20 lg:left-36`, `right-6 xl:right-56`), people on the
  right (beside the tools from xl, below them before). The tools never run
  under either; tool labels show only from 1680px, where the labelled bar
  fits. Those widths are the named breakpoints `wide` (1440px) and `wider`
  (1680px): Tailwind drops `min-[…px]:` classes here, because `tall` is a raw
  media query. `e2e/tests/canvas/layout.spec.ts` checks this across widths.
- **Style panel (left):** kept between the top and bottom bars, since a phone
  browser's own bars can leave about 520px. Everything is two to a row on
  phones and in windows under 700px high (`tall:`), and it scrolls when even
  that doesn't fit (a phone on its side). `layout.spec.ts` checks the sizes.
- **Hidden duplicates:** desktop and mobile toolbars are separate trees
  toggled with `sm:hidden` and `hidden sm:flex`.

### Drawing palette

These are the only hard-coded colors allowed outside the tokens. A shape
stores the first one whatever the theme, so people on either theme share a
room. The light board draws the second: the same hue, 4.5:1 on paper.

| Name | Stored, and drawn on dark | Drawn on light |
| --- | --- | --- |
| White (default; "Black" on light) | `#FFFFFF` | `#1B1A1F` |
| Red | `#FF6B6B` | `#CC2838` |
| Orange | `#FFA94D` | `#C2410C` |
| Yellow | `#FFD43B` | `#8F6400` |
| Green | `#51CF66` | `#287D3A` |
| Blue | `#4DABF7` | `#1A6AB8` |
| Violet | `#B197FC` | `#6741D9` |
| Gray | `#868E96` | `#5C636A` |

- `boardColor()` in `draw/paint.ts` does this, for any colour (one outside the
  palette is darkened until it reads). Use it whenever a stored colour is
  drawn or shown in a swatch, and never store its result.
- Not changed by the theme: notes (paper with dark ink), pictures, comment
  pins and cursors. Highlighter keeps its bright colour on light, at 60%.
- Exports use the theme on show.

Stroke widths: Thin `2`, Medium `4`, Bold `8`. Shapes saved without style
render as `LEGACY_STYLE` (`#FFFFFF`, `1.5`, no fill).

### Connectors

Any line or arrow whose start or end is on a rectangle-family shape, an
ellipse or text attaches to that shape. While drawing, or while dragging an
endpoint handle, the shape it would attach to gets a solid outline in the
selection colour. An attached end:

- sits on the shape's outline, `6` units plus half the shape's stroke width
  outside it;
- aims at the other shape's centre when both ends are attached, otherwise at
  the free end;
- follows the shape when it moves or resizes, on every screen.

Dragging a connector on its own detaches any end whose shape isn't also
selected; undo re-attaches it. Dragging an endpoint handle onto a shape
attaches it, and onto empty canvas detaches it. Deleting a shape leaves its
connectors where they are, and undoing the delete re-attaches them.
Duplicating shapes together with a connector attaches the copy to the copies.

### Tool lock

- **Unlocked (the default):** after one shape, line, arrow or text, the
  canvas switches to **Select** with the new shape selected, ready to move,
  resize or restyle.
- **Locked** (the padlock at the start of the toolbar, or `Q`): the tool
  stays active for the next shape. The choice is remembered per browser.
- Pencil, highlighter, eraser, laser and hand stay active either way,
  because they're used in long runs.

### Eraser and taps

- The eraser takes every shape within `ERASER_RADIUS` (10 screen px, at any
  zoom) of its path, checked along the whole swipe, so small shapes aren't
  skipped by a fast stroke. It ignores the selection.
- A tap with a shape, line or arrow tool (under `MIN_SHAPE_SIZE`, 3 screen
  px) makes nothing. A pencil or highlighter tap is a dot, and can be hit.
- On phones the eraser sits in the right-hand column with Hand and Select
  (the top toolbar scrolls; the eraser must never be off-screen).

### Action bar

Bottom right on desktop, bottom centre on phones. Left to right: To front /
To back, Group / Ungroup (with a selection), Undo, Redo, Grid, zoom (−,
level, +), Fit, Re-center, Export (and its "Export as" chevron: PNG, SVG or PDF, each with
a one-line hint), Present (when the room has frames), Theme (from `sm`; phones have it beside the navigation tools), Live (just the dot below `lg`).

- It must fit a 360px phone without scrolling. Below `md`, spacing tightens
  and Grid, Re-center and Present are left out (Fit and the 100% reset cover
  Re-center, which shows only from `lg`). Labels show from 1440px only, where the widest bar fits with
  them; below that the buttons are icons with tooltips. On a phone, a
  selection makes the bar scroll sideways rather than run off-screen.
  `layout.spec.ts` checks the widest bar. Check the width before adding a
  button.
- Keep the zoom buttons on small screens too: not everyone knows to pinch,
  and Fit has no gesture.

### Presence and following

- Everyone else in the room shows top right as an initial in their cursor
  colour: up to 5, then `+N`. One entry per tab, so two tabs show twice.
- Colours: a person's usual colour (from their user id), unless someone
  already in the room has it; then the next free one. Cursors and avatars
  share the lookup (`colorFor()`), so they always match.
- Clicking someone follows their view: their zoom, centred on what they're
  looking at. On a smaller screen you see the middle of their view, on a
  bigger one more around it. (Fitting all of it in zoomed smaller screens
  out, and two people following each other zoomed each other out without
  end.) Two people may follow each other: they settle on one view. A 4px frame in their colour
  and a "Following Bob · Stop" chip show it's on.
- Following stops on Stop, `Esc`, clicking them again, any view change of
  your own (wheel, Hand, pinch, zoom buttons, Fit, Re-center), or when they
  leave.
- **Who follows you.** Left of the avatars, a panel pill with an Eye
  icon and the count, no words (the tooltip and label say "N following
  you"). Clicking it opens a panel below listing them by name, like the
  presenter's audience list. `Esc` or a click elsewhere closes it. It hides
  while nobody follows you.

### View only

- A viewer gets Hand, Laser and Comment only: no shape tools, eraser, lock,
  undo, redo, layer order or grid. A "View only" badge (Eye icon) sits where the
  tools were; its tooltip says what they can do. Following, zoom, the laser
  and Export still work.
- Shortcuts for drawing tools do nothing; `Esc` still works.
- When the owner changes the role, the canvas switches live (within about
  2s), with no reload. Dropping to view-only ends whatever was in progress.
- The owner sees both codes on the room card ("Can edit" and "View only")
  and in Members, where each person has an Edit / View switch, pending
  requests included ("Asked to view").
- The live join prompt says "wants to view this room" for view-only requests.

### Connection

- The canvas never disappears when the link drops. A `sun` banner, bottom
  centre, says "Connection lost. Retrying in Ns" with a "Retry now" button,
  and what happens to edits: "2 changes waiting. Keep going: they'll save
  when you're back."
- Back online: "Saving N changes…" or "Catching up…" (a dark pill with a
  spinner) while the queue and board sync, then a `mint` "Back online.
  Everything's saved." for 3s. Nothing shows while all is well.
- The action bar's dot is `mint` "Live" or a pulsing `sun` "Offline".
- With changes not yet saved, "Rooms" takes two clicks: the first shows "2
  changes not saved. Click again to leave anyway." in a chip under the
  button. Closing the tab asks first.
- Only the very first connection failing shows the full "Lost the line."
  screen.

### Local board

- `/draw` is the same canvas without what needs other people: no Comment
  tool or `C`, presence, join requests or "Live". The top-left button is
  "Home" and goes to the landing page.
- In place of "Live": a drive icon with a `mint` dot, "Saved on this device"
  (the words show from 1680px; phones have the button under Theme). The dot
  is `sun` for "Saving…" and "Not saved".
- **Share** is a `sun` pill, top right where a room shows people. Its dialog
  says what will be uploaded and who can open it, asks for a room name, then
  shows both codes. Signed out, its button is "Sign in to share". Closing is
  off while it uploads; a failure offers Retry.
- The status button opens a dialog saying where the board lives, that it isn't encrypted,
  what can delete it, and **Delete board** (the two-step confirm).
- The same dialog has "Download a copy" and "Open a file". Opening over a
  board that isn't empty asks first ("Replace this board?"), says what's in
  the file and offers to download the current board.
- **Install:** a quiet panel pill left of Share, only where the browser can
  install the site. It asks with the browser's own question; Safari gets a
  dialog with the steps. After a no it goes for good, and "Install app" in
  the board's dialog remains. Never shown inside the installed app.
- When saving fails, a `sun` notice in the banner's place says why, how many
  changes are waiting, and what to do. If storage is blocked from the start,
  a full screen says so before anything can be drawn and lost.
- The landing page's main button for signed-out visitors is "Start drawing,
  no account".

### Touch

- One finger acts as the mouse, with whatever tool is active.
- Two fingers pinch-zoom and pan together, following the fingers directly
  (no easing), with the point between them staying put.
- A second finger cancels what the first one started: a stroke or shape in
  progress is dropped, not saved. After a pinch, the finger left on the screen
  does nothing until every finger lifts.

### Snapping and guides

- **The grid is the background dots.** They pan and zoom with the canvas,
  `GRID_SIZE` (24) world units apart. Zoomed far out, every 2nd (4th, ...)
  dot shows, so they never get closer than 12px.
- **Snap to grid** is off by default. The **Grid** toggle in the action bar
  (or `Ctrl/⌘+'`) turns it on, and the choice is remembered per browser. When
  on, new shapes (not pencil or highlighter), moves (the selection's top-left
  corner), resize handles and line endpoints land on the grid.
- **Shape snapping** is always on while moving. The selection's left, centre
  and right line up with other shapes' left, centre and right within 6 screen
  px, and likewise top, middle and bottom. It wins over the grid. A 1px pink
  guide (`GUIDE_RGB` `240, 101, 149`) shows each alignment, running across
  both shapes.
- Holding `Alt` turns all snapping off for that gesture.

### Pencil smoothing

Freehand strokes (pencil and highlighter) are drawn as curves through the
midpoints between recorded points, not as straight segments. This happens
when drawing, so strokes saved before it are smoothed too, and stored points
never change. A stroke that ends within 3px of where it started is drawn as a
closed loop, with no corner at the join. While drawing, a point closer than 2
screen px to the previous one isn't recorded (`FREEHAND_MIN_STEP`): that's
hand jitter, and it only makes strokes bigger.

### Highlighter

A pencil mark drawn wide and see-through: `strokeWidth × 3 + 10` wide (16, 22
and 34 for Thin, Medium and Bold) at 35% opacity, in the line colour. Each
mark is one stroke, so where it crosses itself it doesn't get darker;
separate marks do build up. It stacks like any shape, so to highlight
something already drawn, draw the mark over it. The selection halo is drawn
at full strength. Click anywhere on the mark's width to select it.

### Fill

Rectangles (including rounded ones), ellipses, diamonds and triangles can be
filled. The fill row appears in the style panel only for shape tools and the
Select tool.

The line and the fill have separate colours from the same palette. For tools
that can fill, a **Line / Fill** switch sits above the palette; it decides which
colour the palette sets. In Fill mode the swatches are rounded squares rather
than circles. Other tools hide the switch, and the palette sets the line colour.
Picking a fill colour while the fill is None switches it to Solid, both for new
shapes and for selected ones.

| Fill | Looks like |
| --- | --- |
| None (default) | Outline only. Only the edge is clickable. |
| Solid | The fill colour mixed 35% into the canvas colour: opaque but darker than an outline of the same colour, so the edge still reads. |
| Hatch | Diagonal strokes in the fill colour, half the stroke width, clipped to the shape. Spacing grows with stroke width. |
| Rough | Hand-drawn hachure in the fill colour: parallel lines at about −41°, unevenly spaced and slightly bowed, each drawn twice with a small offset. Seeded by shape id, so it looks the same on every client and every frame (it changes only when the shape is resized). Shapes saved with the retired `scribble` fill draw as Rough. |

Shapes filled before fill colours existed have no `fillColor`, and their fill
follows the stroke colour.

Filled shapes can be selected by clicking anywhere inside them. Rounded corners
use a quarter of the short side, at most 32.

### Selection

- The selection color is `rgb(124, 156, 255)` (`SELECTION_RGB` in `draw/paint.ts`).
  Always go through `selectionColor(alpha)`.
- Selected shapes get a **halo**: a wider, translucent stroke drawn behind the
  shape. Don't recolor the shape itself, because the user's chosen color must
  stay visible.
- The drag (marquee) box is a light tint fill with a solid border in the same
  color.
- Only the 8 handle squares (corners and side midpoints of the dashed box)
  resize. The sides of the box and the shape's own outline move it, because
  an outlined shape is picked up by its edge and must never resize by
  accident. A single line shows its two endpoint handles instead.
- Once something is selected, a press anywhere inside its dashed box drags
  the selection, even over the hollow middle of an outline. Shift+click still
  adds to or removes from the selection.

### Sticky notes

One click with the Sticky tool (`N`) places a 200px square note centred on
the pointer, with its text editor already open.

Notes look like paper, so they never pass for a filled rectangle: a strip of
frosted tape across the top edge (turned a few degrees, steady per note), the
bottom-right corner folded up, a soft drop shadow, and light from above. The
text is handwritten in Caveat (`--font-hand`, `font-hand`), in a dark ink
(`STICKY_INK`) whatever the note colour. It starts at 28px and shrinks to fit.
Caveat is for sticky notes only. Everything else on the canvas stays in Inter.
Zoomed out, a note draws flat (no tape, fold or shading). Its box is still
the plain square, for hit-testing, selection and label layout.
While the tool is active, the left panel shows only the note colours. The
default is yellow, and the choice is remembered per browser
(`mspaint:note-color`).

### Images

Paste a screenshot or a copied picture (`Ctrl/⌘+V`), or drop image files on
the board. Pictures land under the pointer (a drop, where it's dropped),
side by side when there are several, at the size they were on screen, and
no bigger than 60% of the view. They arrive selected, with the Select tool.

- A picture has no style: no outline, fill or label. The style panel hides
  while only pictures are selected, and double-click does nothing.
- Resizing keeps its proportions.
- A picture shows at once for the person adding it, offline too. For others,
  while loading, before its upload lands, or if it can't load, it shows as a
  dashed box with "Loading image…", "Waiting for the image…" or "Image
  unavailable". After an hour, one whose upload never came is unavailable,
  and is cleared from the board within the next hour.
- While uploading, a panel pill above the quick actions says "Adding the
  image…" (with a spinner); offline, "The image will be saved when you're
  back online". A refused picture leaves the board. Failures ("Images can be at most 3 MB", "Only
  images can be dropped on the board", …) take its place in vermilion with
  white text, and go after 6s or on dismiss.
- Viewers see pictures but can't add them.

### Groups

`Ctrl/⌘+G` groups the selection and `Ctrl/⌘+Shift+G` ungroups it. The
action bar shows Group and Ungroup when they apply. Clicking or marquee-
touching any member selects the whole group. Grouping and ungrouping can be
undone.

### Frames

The Frame tool (`F`) draws a named area: a faint panel with a thin light
border and its name above the top-left corner, in small grey text cut to the
frame's width. New frames are named "Frame 1", "Frame 2" and so on.
Double-click the name to rename. Clicking the name selects the frame, and
dragging a frame carries every shape lying wholly inside it. Frames have one
look, so the style panel hides for the Frame tool.

- **Export** with only frames selected gives exactly their area.
- **Present** shows the frames one at a time, sorted by name (numbers
  counted: "Frame 2" before "Frame 10"). It starts at the selected frame, or
  the first one. Only the frame's contents are drawn, fitted to the screen,
  and all the chrome hides except a pill at the bottom: ‹ name · i / n ›
  and Exit. Arrows, Space, `Enter` and `PageDown` step forward; `←`, `↑`,
  `PageUp` and `Backspace` step back; `Esc` exits. Nothing can be edited
  while presenting. The laser still works.
- **Presenting to the room.** Presenting is live: everyone else in the room
  follows along, frame by frame, including whoever joins midway. They
  don't need to accept first. Their pill reads "Alice is presenting ·
  name · i / n" (a sun Presentation icon first) with Leave, and has no
  arrows: only the presenter moves, and their keys do nothing. `Esc` or
  Leave goes back to the board. Then a pill under the toolbar, "Alice is
  presenting" with a sun "Follow along" button, joins again at the frame on
  show. Someone else pressing Present takes over, and the old presenter
  follows them. When the presenter stops or leaves, everyone is back on the
  board. Lasers show to everyone, so pointing works for both sides.
- **Who's following.** The presenter's bar shows, between the arrows and
  Exit, a Users icon with "N following", and "· N stepped out" in chalk-faint
  when anyone has (the words hide on narrow screens; the count stays).
  Clicking it opens a panel above the bar listing both, by name ("Nobody
  right now." when no one follows). `Esc` or a click elsewhere closes it;
  `Esc` there doesn't end the presentation. It hides while nobody else is in
  the room.

### Comments

The Comment tool (`C`) pins a comment to a shape. Click a shape (anywhere
inside an outline, or on a line) and the Comments panel opens with a box for
it. Clicking empty canvas asks for a shape instead. Frames take a comment only
where no other shape is. Viewers can comment.

- **Pins:** each shape with open threads gets a speech bubble just off its
  top-right corner, in screen space (the same size at any zoom). It is sun
  with an ink outline and the number of comments in those threads ("9+"
  past nine). It turns cobalt with white text while its thread is open in the
  panel. Clicking a pin opens its thread, with any tool, and the pointer
  shows it can be clicked. Pins hide while presenting and are never exported.
- **Panel:** right side, below the people list, the dark chrome style. Its
  header shows the open count, a "Resolved n" toggle (resolved threads shown
  dimmed after the open ones) and a close button. Newest thread first. Each
  thread is headed by the shape's name ('Sticky note "Ship it"'), which pans
  to the shape, and by Resolve (mint) or Reopen. The thread the canvas
  pointed to has a sun border and scrolls into view. "Deleted shape" marks a
  thread whose shape was erased.
- **Writing:** `Enter` posts, `Shift+Enter` adds a new line, and `Esc` clears
  the box, or cancels when it's empty. Online, the text stays until the
  server has it (up to 8s), and failures show under the box in vermilion.
  Offline, posting still works: the comment shows at once.
- **Unconfirmed:** a comment the room hasn't confirmed shows sun "Sending…"
  (or "Waiting for the connection" while offline) in place of its time, and
  has no bin yet. A queued write the room later refuses is undone, with a
  dismissable banner at the top of the panel (vermilion tint, white text).
- **@mentions:** typing `@` in a comment box lists the room's people
  (names that start with the text first, at most six). Arrow keys move
  through the list, `Enter` or `Tab` picks and `Esc` closes. In posted
  comments a mention is sun text, and a mention of you is a sun chip with
  ink text.
- **Unread badge:** a vermilion count ("9+" past nine) on the Comment tool's
  corner for mentions you haven't seen. Opening the panel clears it and
  marks those threads "Mentions you" (a small vermilion pill) until you close
  it.
- **Deleting** is for the author and the room's owner. A bin appears on
  hover, and a two-step inline confirm follows: "Delete the thread and its
  replies?" / Delete / Keep.

### Laser pointer

Hold and drag to point. The trail is a soft red glow (`LASER_RGB`
`255, 77, 77`) under a pale core, with a dot at the tip. Each part fades and
thins over 900ms. It looks the same for everyone in the room and is never
saved, undone or selectable. The style panel is hidden while the laser is the
active tool.

### Live cursors

- Colors come from `CURSOR_COLORS` (8 hues), picked by a stable hash of
  `userId`, so a person keeps their color across reloads.
- Each cursor is drawn as a pointer and a username tag in that color.
- Cursors are sent at most every 40ms. A cursor silent for 30s is dropped.

### Text

- Text is edited in a real `<textarea>` placed exactly over the canvas text.
  It uses the same font (the page's Inter), size, line height (`1.25×`) and
  baseline, so nothing moves when editing starts or ends. The canvas skips
  drawing the shape while it is being edited.
- New text is 24px on screen at the current zoom. Resize it with the selection
  handles. Text always scales uniformly, so a selection that contains text
  keeps its proportions.
- Clicking away, `Esc` or switching tools saves the text. Saving empty text
  deletes the shape. Both can be undone.

### Keyboard

| Key | Action |
| --- | --- |
| `H` `V` `T` `L` `A` `P` `M` | Hand, Select, Text, Line, Arrow, Pencil, Highlighter (marker) |
| `K` | Laser pointer |
| `C` | Comment: click a shape to comment on it |
| `Enter` / `Shift+Enter` in a comment box | Post / new line |
| `R` `U` `O` `D` `G` | Rectangle, Rounded rectangle, Ellipse, Diamond, Triangle |
| `N` `F` | Sticky note, Frame |
| `E` | Eraser |
| `Q` | Lock the tool (keep it active after each shape) |
| `Ctrl/⌘+Z` | Undo |
| `Ctrl/⌘+Shift+Z`, `Ctrl/⌘+Y` | Redo |
| `Ctrl/⌘+A` | Select all |
| `Ctrl/⌘+D` | Duplicate |
| `Ctrl/⌘+C` / `Ctrl/⌘+X` / `Ctrl/⌘+V` | Copy / cut / paste shapes: across rooms and tabs (pictures are copied into the room); a copy also pastes into other apps as a PNG; a pasted image becomes a picture; other text pastes as text |
| `Ctrl/⌘+G` / `Ctrl/⌘+Shift+G` | Group / ungroup the selection |
| `Ctrl/⌘+]` / `Ctrl/⌘+[` | Bring selection to front / send to back |
| `Ctrl/⌘+'` | Toggle snap to grid |
| `+` / `-` | Zoom in / out (100% → 125% → 150% → 200% …; `Ctrl` is left to the browser's page zoom) |
| `Shift+1` | Zoom to fit everything (never past 100%) |
| `Shift+0` | Zoom to 100% (also: click the zoom level) |
| `Ctrl/⌘+wheel`, or pinch | Zoom at the pointer / between the fingers |
| Hold `Alt` while drawing, moving or resizing | Don't snap |
| `Delete` / `Backspace` | Delete selection |
| `Esc` | Clear selection / cancel; finishes text while typing |
| `Enter` (one text selected) / double-click text | Edit the text |
| `Enter` (one shape selected) / double-click a shape / Text tool click inside it | Edit the shape's label |
| Double-click empty canvas (Select tool) | New text |
| `Ctrl/⌘+Shift+E` | Export PNG: the selection (selected frames: just their area), or everything |
| Double-click a frame's name | Rename the frame |
| While presenting: `→` `Space` `Enter` / `←` `Backspace` / `Esc` | Next frame / previous frame / stop |
| Following a presentation: `Esc` | Back to the board (Follow along rejoins) |
| `Ctrl/⌘+Enter` while typing | Finish text (`Enter` alone is a new line) |

Shortcuts are ignored while typing in an input or text box. New shortcuts must
not shadow browser essentials (`Ctrl+R`, `Ctrl+L`, `Ctrl+T`, and so on).

---

## Voice and copy

- Keep it short, warm and plain, and slightly playful. For example:
  - "Knock, knock." on the waiting screen.
  - "No one is waiting."
  - "Takes ten seconds. Then start drawing."
- Use sentence case everywhere. Buttons are verbs: "Approve", "Reset", "Sign in".
- Errors say what failed, not why the code failed:
  - Good: "Couldn't load members".
  - Bad: "Request failed with status 500".
  - Pass a fallback to `errorMessage(err, "…")`.
  - Auth errors are fixed: "Wrong email or password" (never which one), and
    "Too many … Try again in N minutes." for rate limits. The server writes
    both; show them as they are.
- Hints say the consequence: "The current code stops working. Existing members
  keep access."
- The product name is **draw.app**, always lowercase, even at the start
  of a sentence. In the logo, `.app` is vermilion.

## Accessibility

- The focus ring is global (`focus-visible` cobalt outline). Never set
  `outline-none` without a replacement.
- Icon-only buttons need an `aria-label`. Toggles need `aria-pressed`. Tools
  need `aria-keyshortcuts`.
- Alerts use `role="alert"` and dialogs use `role="dialog"` (via `Modal`).
- Decorative SVGs and shapes get `aria-hidden`.
- Text on `paper` uses `ink` or `ink-soft`. Use `ink-faint` only for
  non-essential hints.
- Small text needs 4.5:1 against its background (WCAG AA), and the a11y specs
  check it. White text goes on `vermilion-dark` or `-deep`, never on plain
  `vermilion` (3.5:1): keep that for fills, borders, dots and large display
  type. `.btn-primary` is `vermilion-dark`, hovering to `-deep`.
- Anything clickable is at least 24px in both directions (WCAG 2.2 target
  size), menu arrows beside a tool included.

## Don'ts

- Don't use blurred drop shadows on paper UI. Shadows are hard and ink-colored.
- Don't use more than one `btn-primary` per view.
- Don't use raw Tailwind palette colors (`blue-500`, `gray-200`).
- Don't import `@repo/ui/styles.css` into the web app. It overrides responsive
  display utilities.
- Don't put light paper UI on the canvas or dark panels on paper pages.
