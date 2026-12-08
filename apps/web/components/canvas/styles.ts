export const PANEL =
  "flex items-center gap-1 rounded-2xl border border-white/10 bg-slate-panel/95 p-1.5 shadow-2xl shadow-black/40 backdrop-blur";
/** The tool bars: the same panel, a little tighter. */
export const TOOLBAR = PANEL.replace("gap-1", "gap-0.5").replace("p-1.5", "p-1").replace("rounded-2xl", "rounded-xl");
