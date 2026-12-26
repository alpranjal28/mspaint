// Tuning for the canvas: sizes, timings and limits (screen px unless a
// comment says world units).

// Text: line height as a multiple of font size, default on-screen size for new
// text, and the smallest size a resize may shrink it to.
export const TEXT_LINE_HEIGHT = 1.25;
export const TEXT_DEFAULT_SIZE = 24; // screen px; stored in world units (÷ zoom)
export const TEXT_MIN_SIZE = 4;
// Labels inside shapes: this size in world units, shrinking to fit.
export const LABEL_SIZE = 20;
export const LABEL_MIN_SIZE = 10;
export const LABEL_PAD = 8;

// Eraser reach around the pointer, and the smallest drag that makes a shape
// (a tap with a shape tool makes nothing), both in screen px.
export const ERASER_RADIUS = 10;
export const MIN_SHAPE_SIZE = 3;
// Zoom: limits, the levels the +/- buttons step through, and Fit's margin.
export const MIN_SCALE = 0.1;
export const MAX_SCALE = 5;
export const ZOOM_STEPS = [0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 5];
export const FIT_MARGIN = 80; // screen px around the drawing
// Export: margin around the drawing, pixel density, and a size cap.
export const EXPORT_PADDING = 32;
export const EXPORT_SCALE = 2;
export const EXPORT_MAX_PX = 8192;

// The grid is the background dots: GRID_SIZE world units apart, panned and
// zoomed with the canvas. Shape snapping lines a moving selection's edges and
// centres up with other shapes'. Holding Alt turns both off.
export const GRID_SIZE = 24;
export const SNAP_DISTANCE = 6; // screen px
export const GUIDE_RGB = "240, 101, 149";

export const FREEHAND_MIN_STEP = 2; // screen px between recorded pencil points

// A pencil stroke drawn wide and see-through. One stroke() per mark, so where
// a mark crosses itself it doesn't darken; separate marks do build up.
export const HIGHLIGHT_ALPHA = 0.35;
export const HIGHLIGHT_ALPHA_LIGHT = 0.6; // the light board: the same bright inks, on paper

// A fading trail, never stored: sent as batched "laser" messages that the
// server relays without touching the database.
export const LASER_FADE_MS = 900;
export const LASER_SEND_INTERVAL_MS = 30;
export const LASER_RGB = "255, 77, 77";

export const CONNECTOR_GAP = 6; // space between an attached end and the outline
export const BIND_REACH = 8; // screen px outside a shape that still attaches

export const CURSOR_SEND_INTERVAL_MS = 40; // ~25 updates/s per person
export const VIEWPORT_SEND_INTERVAL_MS = 100; // the view, for anyone following you
// A drag or resize sends each moved shape at most this often (~20/s): smooth
// enough for others, and a group of many shapes doesn't flood the link.
export const LIVE_MOVE_INTERVAL_MS = 50;
// Save status reaches the UI at most this often (it re-renders the page).
export const SYNC_EVENT_INTERVAL_MS = 250;

export const CURSOR_STALE_MS = 30_000; // safety net if a leave message is missed
/**
 * Shape writes wait in an outbox until the server echoes them back (it does
 * that only after storing them). One not echoed after this long is sent again:
 * the link may have dropped it, or a rate limit did.
 */
export const RESEND_AFTER_MS = 5_000;
/**
 * Drawing only what's on screen. A shape is skipped when its bounds, padded
 * by this many screen px (selection halo, arrowheads, rough fills' overshoot),
 * miss the view.
 */
export const CULL_MARGIN_PX = 40;
/** Zoomed out past this, pencil strokes drop points closer than a screen pixel apart. */
export const LOD_BELOW_SCALE = 0.75;
/** Text smaller than this on screen can't be read: labels are skipped, text is drawn as a faint bar. */
export const LEGIBLE_TEXT_PX = 4;

// Sticky notes: placed with one click, this size, centred on the click.
export const STICKY_SIZE = 200;
/** Note text: dark on every note colour. */
export const STICKY_INK = "#1E1E24";
export const STICKY_DEFAULT_COLOR = "#FFD43B";

/** Handwriting reads smaller than Inter at one size: notes start bigger. */
export const STICKY_LABEL_SIZE = 28;
export const STICKY_FONT_WEIGHT = 600;

// Frames: the name sits above the top-left corner, in world units.
export const FRAME_NAME_SIZE = 14;
export const FRAME_TAG_H = 20; // the name's clickable strip
export const FRAME_TAG_GAP = 4;
/** Comment pins: radius in screen px, and colours (the sun and cobalt tokens, ink). */
export const PIN_R = 12;
export const PIN_FILL = "#FFC53D";
export const PIN_ACTIVE = "#2F5BFF";
export const PIN_INK = "#1B1A1F";

/** Screen px kept around a frame while presenting it. */
export const PRESENT_MARGIN = 24;

/** After a rejoin, how long to wait for re-sent writes before reloading the board anyway. */
export const REJOIN_SETTLE_MS = 4_000;
