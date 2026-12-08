export type PresenceUser = { connId: string; userId: string; username: string; color: string };
export const MAX_AVATARS = 5;

/** Who else is here. Click someone to follow their view; again to stop. */
export function PresenceList({
  users,
  following,
  onFollow,
}: {
  users: PresenceUser[];
  following: string | null;
  onFollow: (connId: string | null) => void;
}) {
  if (!users.length) return null;
  const shown = users.slice(0, MAX_AVATARS);
  const rest = users.length - shown.length;
  return (
    <div className="flex items-center" role="group" aria-label="People in this room">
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
