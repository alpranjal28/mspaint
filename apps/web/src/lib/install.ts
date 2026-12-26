"use client";
import { useSyncExternalStore } from "react";

/** Chrome's and Edge's offer to install, held until someone presses Install. */
type InstallPrompt = Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

/**
 * How this browser installs the site: by asking (`prompt`), or by hand from
 * a menu (`ios`: Share, `mac`: Safari's File menu). Null: it can't, or it's
 * already the installed app.
 */
export type InstallWay = "prompt" | "ios" | "mac" | null;

const HIDDEN_KEY = "mspaint:install-hidden";
let offer: InstallPrompt | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((fn) => fn());

if (typeof window !== "undefined") {
  // It comes once, soon after the page loads, so listen from the start.
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault(); // our button asks, not a bar over the drawing
    offer = e as InstallPrompt;
    changed();
  });
  window.addEventListener("appinstalled", () => {
    offer = null;
    changed();
  });
}

function currentWay(): InstallWay {
  const nav = navigator as Navigator & { standalone?: boolean };
  if (nav.standalone || window.matchMedia("(display-mode: standalone)").matches) return null;
  if (offer) return "prompt";
  const ua = navigator.userAgent;
  // iPads say they're Macs; Macs have no touch screen.
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "ios";
  if (/Macintosh/.test(ua) && /Version\/(\d+)/.test(ua) && Number(/Version\/(\d+)/.exec(ua)![1]) >= 17 && /Safari/.test(ua) && !/Chrome/.test(ua)) return "mac";
  return null;
}

const isHidden = () => localStorage.getItem(HIDDEN_KEY) === "1";
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};

/** `hidden`: they've said no, so the button over the board goes (the board's dialog still has it). */
export function useInstall(): { way: InstallWay; hidden: boolean } {
  const way = useSyncExternalStore(subscribe, currentWay, () => null);
  const hidden = useSyncExternalStore(subscribe, isHidden, () => true);
  return { way, hidden };
}

export function hideInstall() {
  localStorage.setItem(HIDDEN_KEY, "1");
  changed();
}

/** Shows the browser's own install question. */
export async function askToInstall() {
  const asked = offer;
  if (!asked) return;
  offer = null; // it can only be used once
  await asked.prompt();
  const { outcome } = await asked.userChoice;
  if (outcome === "dismissed") hideInstall();
  changed();
}

/**
 * Lets the local board open offline (public/sw.js). Production only: the dev
 * server's files change under the same names, so keeping them would show old code.
 */
export function registerOffline() {
  if (!("serviceWorker" in navigator)) return;
  if (process.env.NODE_ENV === "production") {
    navigator.serviceWorker
      .register("/sw.js", { scope: "/draw", updateViaCache: "none" })
      .catch((err) => console.error("The board won't open offline:", err));
  } else {
    // One left from trying a production build on this address.
    navigator.serviceWorker.getRegistrations().then((all) => all.forEach((r) => void r.unregister()), () => {});
  }
}
