// Apart from theme.ts, which has hooks: the root layout is a server component.
export const THEME_KEY = "mspaint:theme";
export const LIGHT_QUERY = "(prefers-color-scheme: light)";

/**
 * Runs in <head> before anything is drawn, so a light canvas doesn't flash
 * dark while the page loads. Same rule as `resolve` in theme.ts.
 */
export const THEME_SCRIPT = `try{var t=localStorage.getItem("${THEME_KEY}");if(t==="light"||(t==="system"&&matchMedia("${LIGHT_QUERY}").matches))document.documentElement.dataset.board="light"}catch(e){}`;
