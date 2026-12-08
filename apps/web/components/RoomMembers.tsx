"use client";
import { useCallback, useEffect, useState } from "react";
import { Check, Eye, Pencil, RefreshCw, UserMinus, X } from "lucide-react";
import { authedRequest, errorMessage } from "../src/lib/auth";
import { Modal } from "./ui/Modal";
import { Spinner } from "./ui/PageLoader";

interface Member {
  userId: string;
  username: string;
  status: "pending" | "approved";
  role: "editor" | "viewer";
  since: string;
}

/** Edit / View for one person. Applies to open canvases within seconds. */
function RoleSwitch({
  member,
  disabled,
  onChange,
}: {
  member: Member;
  disabled: boolean;
  onChange: (role: "editor" | "viewer") => void;
}) {
  const option = (
    role: "editor" | "viewer",
    label: string,
    Icon: typeof Eye,
  ) => {
    const on = member.role === role;
    return (
      <button
        type="button"
        onClick={() => !on && onChange(role)}
        disabled={disabled}
        aria-pressed={on}
        aria-label={`${member.username} can ${role === "editor" ? "edit" : "only view"}`}
        title={
          role === "editor"
            ? "Can draw and edit"
            : "Can look, follow and point, not draw"
        }
        className={`flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold transition-colors ${
          on ? "bg-ink text-paper" : "text-ink-soft hover:bg-paper-deep"
        }`}
      >
        <Icon className="h-3.5 w-3.5" /> {label}
      </button>
    );
  };
  return (
    <span
      className="flex shrink-0 rounded-lg border-2 border-ink/15 p-0.5"
      role="group"
      aria-label={`Access for ${member.username}`}
    >
      {option("editor", "Edit", Pencil)}
      {option("viewer", "View", Eye)}
    </span>
  );
}

/** A share code with what it does, and a guarded reset. */
function CodeSection({
  label,
  code,
  hint,
  busy,
  onReset,
}: {
  label: string;
  code: string;
  hint: string;
  busy: boolean;
  onReset: () => Promise<void>;
}) {
  const [confirm, setConfirm] = useState(false);
  return (
    <section className="rounded-xl border-2 border-dashed border-ink/30 p-3">
      <h4 className="eyebrow mb-1">{label}</h4>
      <div className="flex items-center justify-between gap-3">
        <span className="font-mono tracking-[0.2em]">{code}</span>
        {confirm ? (
          <span className="flex gap-1.5">
            <button
              onClick={async () => {
                await onReset();
                setConfirm(false);
              }}
              disabled={busy}
              className="btn-danger px-3 py-1.5"
            >
              {busy ? <Spinner className="h-4 w-4" /> : "Reset"}
            </button>
            <button
              onClick={() => setConfirm(false)}
              className="btn-ghost px-3 py-1.5"
            >
              Cancel
            </button>
          </span>
        ) : (
          <button
            onClick={() => setConfirm(true)}
            className="btn-ghost px-3 py-1.5"
            aria-label={`Reset ${label.toLowerCase()}`}
          >
            <RefreshCw className="h-4 w-4" /> Reset
          </button>
        )}
      </div>
      <p className="mt-1 text-xs text-ink-faint">
        {confirm
          ? "The current code stops working. Existing members keep access."
          : hint}
      </p>
    </section>
  );
}

/**
 * Owner-only panel: approve/deny join requests, remove members, and reset the
 * share code. Changes reach open canvases within a couple of seconds.
 */
export function RoomMembers({
  room,
  onClose,
  onChanged,
}: {
  room: { id: number; name: string; shareCode: string; viewCode?: string };
  onClose: () => void;
  onChanged: () => void; // refresh the rooms list (counts, share code)
}) {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [shareCode, setShareCode] = useState(room.shareCode);
  const [viewCode, setViewCode] = useState(room.viewCode);

  const load = useCallback(async () => {
    try {
      const data = await authedRequest<{ members: Member[] }>({
        method: "GET",
        url: `/room/${room.id}/members`,
      });
      setMembers(data.members);
    } catch (err) {
      setError(errorMessage(err, "Couldn't load members"));
      setMembers([]);
    }
  }, [room.id]);

  useEffect(() => {
    load();
  }, [load]);

  const act = async (key: string, request: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await request();
      await load();
      onChanged();
    } catch (err) {
      setError(errorMessage(err, "That didn't work"));
    } finally {
      setBusy(null);
      setConfirmRemove(null);
    }
  };

  const decide = (userId: string, decision: "approve" | "deny") =>
    act(`${decision}:${userId}`, () =>
      authedRequest({
        method: "POST",
        url: `/room/${room.id}/requests/${encodeURIComponent(userId)}/${decision}`,
      }),
    );

  const remove = (userId: string) =>
    act(`remove:${userId}`, () =>
      authedRequest({
        method: "DELETE",
        url: `/room/${room.id}/members/${encodeURIComponent(userId)}`,
      }),
    );

  const resetCode = () =>
    act("reset", async () => {
      const data = await authedRequest<{ shareCode: string }>({
        method: "POST",
        url: `/room/${room.id}/share-code/reset`,
      });
      setShareCode(data.shareCode);
    });

  const resetViewCode = () =>
    act("reset-view", async () => {
      const data = await authedRequest<{ viewCode: string }>({
        method: "POST",
        url: `/room/${room.id}/view-code/reset`,
      });
      setViewCode(data.viewCode);
    });

  const changeRole = (userId: string, role: "editor" | "viewer") =>
    act(`role:${userId}`, () =>
      authedRequest({
        method: "POST",
        url: `/room/${room.id}/members/${encodeURIComponent(userId)}/role`,
        data: { role },
      }),
    );

  const pending = members?.filter((m) => m.status === "pending") ?? [];
  const approved = members?.filter((m) => m.status === "approved") ?? [];

  return (
    <Modal open onClose={onClose} title={`Members · ${room.name}`}>
      {error && (
        <p
          role="alert"
          className="mb-3 text-sm font-medium text-vermilion-dark"
        >
          {error}
        </p>
      )}

      {members === null ? (
        <div className="flex justify-center py-8 text-ink-soft">
          <Spinner />
        </div>
      ) : (
        <div className="max-h-[50vh] space-y-5 overflow-y-auto pr-1">
          <section>
            <h4 className="eyebrow mb-2">Requests ({pending.length})</h4>
            {pending.length === 0 ? (
              <p className="text-sm text-ink-faint">No one is waiting.</p>
            ) : (
              <ul className="space-y-2">
                {pending.map((m) => (
                  <li
                    key={m.userId}
                    className="space-y-2 rounded-xl border-2 border-ink bg-sun-light px-3 py-2"
                  >
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0 truncate font-semibold">
                        {m.username}
                      </span>
                      <span className="shrink-0 text-xs text-ink-soft">
                        {m.role === "viewer"
                          ? "Asked to view"
                          : "Asked to edit"}
                      </span>
                    </span>
                    <span className="flex items-center justify-between gap-2">
                      <RoleSwitch
                        member={m}
                        disabled={!!busy}
                        onChange={(r) => changeRole(m.userId, r)}
                      />
                      <span className="flex shrink-0 gap-1.5">
                        <button
                          onClick={() => decide(m.userId, "approve")}
                          disabled={!!busy}
                          className="btn-primary px-3 py-1.5"
                          aria-label={`Approve ${m.username}`}
                        >
                          <Check className="h-4 w-4" /> Approve
                        </button>
                        <button
                          onClick={() => decide(m.userId, "deny")}
                          disabled={!!busy}
                          className="btn-ghost px-2 py-1.5"
                          aria-label={`Deny ${m.username}`}
                          title="Deny"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section>
            <h4 className="eyebrow mb-2">Members ({approved.length})</h4>
            {approved.length === 0 ? (
              <p className="text-sm text-ink-faint">Only you so far.</p>
            ) : (
              <ul className="divide-y-2 divide-ink/10">
                {approved.map((m) => (
                  <li
                    key={m.userId}
                    className="flex items-center justify-between gap-3 py-2"
                  >
                    <span className="min-w-0 flex-1 truncate">
                      {m.username}
                    </span>
                    <RoleSwitch
                      member={m}
                      disabled={!!busy}
                      onChange={(r) => changeRole(m.userId, r)}
                    />
                    {confirmRemove === m.userId ? (
                      <span className="flex shrink-0 gap-1.5">
                        <button
                          onClick={() => remove(m.userId)}
                          disabled={!!busy}
                          className="btn-danger px-3 py-1.5"
                        >
                          Remove
                        </button>
                        <button
                          onClick={() => setConfirmRemove(null)}
                          className="btn-ghost px-3 py-1.5"
                        >
                          Keep
                        </button>
                      </span>
                    ) : (
                      <button
                        onClick={() => setConfirmRemove(m.userId)}
                        className="rounded-lg p-2 text-ink-faint transition-colors hover:bg-vermilion-light hover:text-vermilion-dark"
                        aria-label={`Remove ${m.username}`}
                        title="Remove from room"
                      >
                        <UserMinus className="h-4 w-4" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <CodeSection
            label="Share code: can edit"
            code={shareCode}
            hint="Anyone with this code can ask to join and draw. You approve each request."
            busy={busy === "reset"}
            onReset={resetCode}
          />
          {viewCode && (
            <CodeSection
              label="Share code: view only"
              code={viewCode}
              hint="Anyone with this code can ask to watch: they can look, follow and point, not draw."
              busy={busy === "reset-view"}
              onReset={resetViewCode}
            />
          )}
        </div>
      )}
    </Modal>
  );
}
