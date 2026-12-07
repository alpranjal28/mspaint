"use client";
import { useCallback, useEffect, useState } from "react";
import { Check, RefreshCw, UserMinus, X } from "lucide-react";
import { authedRequest, errorMessage } from "../src/lib/auth";
import { Modal } from "./ui/Modal";
import { Spinner } from "./ui/PageLoader";

interface Member {
  userId: string;
  username: string;
  status: "pending" | "approved";
  since: string;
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
  room: { id: number; name: string; shareCode: string };
  onClose: () => void;
  onChanged: () => void; // refresh the rooms list (counts, share code)
}) {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [shareCode, setShareCode] = useState(room.shareCode);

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
      })
    );

  const remove = (userId: string) =>
    act(`remove:${userId}`, () =>
      authedRequest({
        method: "DELETE",
        url: `/room/${room.id}/members/${encodeURIComponent(userId)}`,
      })
    );

  const resetCode = () =>
    act("reset", async () => {
      const data = await authedRequest<{ shareCode: string }>({
        method: "POST",
        url: `/room/${room.id}/share-code/reset`,
      });
      setShareCode(data.shareCode);
      setConfirmReset(false);
    });

  const pending = members?.filter((m) => m.status === "pending") ?? [];
  const approved = members?.filter((m) => m.status === "approved") ?? [];

  return (
    <Modal open onClose={onClose} title={`Members · ${room.name}`}>
      {error && (
        <p role="alert" className="mb-3 text-sm font-medium text-vermilion-dark">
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
                    className="flex items-center justify-between gap-3 rounded-xl border-2 border-ink bg-sun-light px-3 py-2"
                  >
                    <span className="truncate font-semibold">{m.username}</span>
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
                  <li key={m.userId} className="flex items-center justify-between gap-3 py-2">
                    <span className="truncate">{m.username}</span>
                    {confirmRemove === m.userId ? (
                      <span className="flex shrink-0 gap-1.5">
                        <button
                          onClick={() => remove(m.userId)}
                          disabled={!!busy}
                          className="btn-danger px-3 py-1.5"
                        >
                          Remove
                        </button>
                        <button onClick={() => setConfirmRemove(null)} className="btn-ghost px-3 py-1.5">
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

          <section className="rounded-xl border-2 border-dashed border-ink/30 p-3">
            <h4 className="eyebrow mb-1">Share code</h4>
            <div className="flex items-center justify-between gap-3">
              <span className="font-mono tracking-[0.2em]">{shareCode}</span>
              {confirmReset ? (
                <span className="flex gap-1.5">
                  <button onClick={resetCode} disabled={!!busy} className="btn-danger px-3 py-1.5">
                    {busy === "reset" ? <Spinner className="h-4 w-4" /> : "Reset"}
                  </button>
                  <button onClick={() => setConfirmReset(false)} className="btn-ghost px-3 py-1.5">
                    Cancel
                  </button>
                </span>
              ) : (
                <button onClick={() => setConfirmReset(true)} className="btn-ghost px-3 py-1.5">
                  <RefreshCw className="h-4 w-4" /> Reset
                </button>
              )}
            </div>
            <p className="mt-1 text-xs text-ink-faint">
              {confirmReset
                ? "The current code stops working. Existing members keep access."
                : "Anyone with this code can ask to join. You approve each request."}
            </p>
          </section>
        </div>
      )}
    </Modal>
  );
}
