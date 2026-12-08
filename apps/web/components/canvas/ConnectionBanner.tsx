import { Check, WifiOff } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { type LinkState, type RoomConnection } from "../../draw/connection";
import { Spinner } from "../ui/PageLoader";

export type SyncState = { pending: number; stale: boolean; resyncing: boolean };

export const changes = (n: number) => (n === 1 ? "1 change" : `${n} changes`);

/**
 * Says when the live link is down and what happens to edits meanwhile, then
 * confirms once it's back and everything is saved. Quiet while all is well.
 */
export function ConnectionBanner({ conn, link, sync }: { conn: RoomConnection; link: LinkState; sync: SyncState }) {
  const [now, setNow] = useState(() => Date.now());
  // "Back online" shows briefly after a drop, once nothing is left to save.
  const [recovered, setRecovered] = useState(false);
  const wasDown = useRef(false);

  useEffect(() => {
    if (link !== "reconnecting") return;
    const t = window.setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [link]);

  useEffect(() => {
    if (link === "reconnecting") {
      wasDown.current = true;
      setRecovered(false);
    } else if (link === "open" && wasDown.current && !sync.resyncing && sync.pending === 0) {
      wasDown.current = false;
      setRecovered(true);
      const t = window.setTimeout(() => setRecovered(false), 3_000);
      return () => clearTimeout(t);
    }
  }, [link, sync.resyncing, sync.pending]);

  let body: ReactNode = null;
  if (link === "reconnecting") {
    const wait = conn.retryAt ? Math.ceil((conn.retryAt - now) / 1000) : 0;
    body = (
      <div className="flex items-center gap-3 rounded-2xl bg-sun py-2 pl-3 pr-2 text-ink shadow-2xl shadow-black/40">
        <WifiOff className="h-5 w-5 shrink-0" aria-hidden />
        <div className="min-w-0 text-sm">
          <p className="font-semibold">
            Connection lost. {wait > 0 ? `Retrying in ${wait}s` : "Reconnecting…"}
          </p>
          <p className="text-ink/75">
            {sync.pending > 0
              ? `${changes(sync.pending)} waiting. Keep going: they'll save when you're back.`
              : "Keep going: your changes will save when you're back."}
          </p>
        </div>
        {wait > 0 && (
          <button
            type="button"
            onClick={() => conn.retryNow()}
            className="shrink-0 rounded-xl bg-ink/10 px-3 py-1.5 text-sm font-semibold hover:bg-ink/20"
          >
            Retry now
          </button>
        )}
      </div>
    );
  } else if (link === "open" && (sync.resyncing || (sync.pending > 0 && sync.stale))) {
    body = (
      <div className="flex items-center gap-2 rounded-full border border-white/10 bg-slate-panel/95 px-4 py-2 text-sm font-medium text-white/80 shadow-2xl shadow-black/40">
        <Spinner className="h-4 w-4" />
        {sync.pending > 0 ? `Saving ${changes(sync.pending)}…` : "Catching up…"}
      </div>
    );
  } else if (recovered) {
    body = (
      <div className="flex items-center gap-2 rounded-full bg-mint px-4 py-2 text-sm font-semibold text-ink shadow-2xl shadow-black/40">
        <Check className="h-4 w-4" aria-hidden /> Back online. Everything's saved.
      </div>
    );
  }

  return (
    <div role="status" aria-live="polite" aria-label="Connection" className="pointer-events-auto max-w-lg">
      {body}
    </div>
  );
}
