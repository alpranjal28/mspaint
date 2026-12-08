import { Eye } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export type PresenceUser = { connId: string; userId: string; username: string; color: string };
/** Someone following our view. */
export type Follower = { connId: string; username: string };
export const MAX_AVATARS = 5;

/**
 * An eye and how many follow your view; on click, who. Like the presenter's audience
 * button, for following someone's view in an ordinary room. Hidden while
 * nobody follows.
 */
function FollowersButton({ followers }: { followers: Follower[] }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", outside, true);
    return () => window.removeEventListener("pointerdown", outside, true);
  }, [open]);
  useEffect(() => {
    if (!followers.length) setOpen(false);
  }, [followers.length]);
  if (!followers.length) return null;
  const summary = `${followers.length} following you`;
  return (
    <div
      ref={root}
      className="relative mr-4"
      onKeyDown={(e) => {
        // Esc closes the list; it mustn't also reach the canvas.
        if (e.key === "Escape" && open) {
          e.preventDefault();
          e.stopPropagation();
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={`Followers: ${summary}`}
        title={`${summary}: see who`}
        className="flex h-9 items-center gap-1.5 rounded-full border border-white/10 bg-slate-panel/95 px-2.5 text-sm font-medium text-white/80 shadow-lg shadow-black/30 backdrop-blur transition-colors hover:text-white"
      >
        <Eye className="h-4 w-4" />
        <span className="tabular-nums">{followers.length}</span>
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Followers"
          className="absolute right-0 top-full mt-2 w-56 rounded-2xl border border-white/10 bg-slate-panel/95 p-3 shadow-2xl shadow-black/40 backdrop-blur"
        >
          <p className="text-xs font-semibold uppercase tracking-wider text-white/50">
            {followers.length === 1 ? "1 person following you" : `${followers.length} people following you`}
          </p>
          <ul className="mt-1 space-y-0.5">
            {followers.map((p) => (
              <li key={p.connId} className="truncate text-sm text-white">
                {p.username}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Who else is here. Click someone to follow their view; again to stop. */
export function PresenceList({
  users,
  following,
  followers = [],
  onFollow,
}: {
  users: PresenceUser[];
  following: string | null;
  /** Who follows our view, shown before the avatars. */
  followers?: Follower[];
  onFollow: (connId: string | null) => void;
}) {
  if (!users.length) return null;
  const shown = users.slice(0, MAX_AVATARS);
  const rest = users.length - shown.length;
  return (
    <div className="flex items-center" role="group" aria-label="People in this room">
      <FollowersButton followers={followers} />
      {shown.map((u) => {
        const active = following === u.connId;
        return (
          <button
            key={u.connId}
            type="button"
            onClick={() => onFollow(active ? null : u.connId)}
            title={active ? `Stop following ${u.username}` : `Follow ${u.username}`}
            aria-label={active ? `Stop following ${u.username}` : `Follow ${u.username}`}
            aria-pressed={active}
            className={`-ml-2 grid h-9 w-9 place-items-center rounded-full border-2 text-sm font-semibold text-ink transition-transform first:ml-0 hover:z-10 hover:-translate-y-0.5 ${
              active ? "z-10 border-white" : "border-slate-panel"
            }`}
            style={{ backgroundColor: u.color }}
          >
            {u.username.trim().charAt(0).toUpperCase() || "?"}
          </button>
        );
      })}
      {rest > 0 && (
        <span
          className="-ml-2 grid h-9 min-w-9 place-items-center rounded-full border-2 border-slate-panel bg-slate-panel px-2 text-xs font-medium text-white/70"
          title={users.slice(MAX_AVATARS).map((u) => u.username).join(", ")}
        >
          +{rest}
        </span>
      )}
    </div>
  );
}
