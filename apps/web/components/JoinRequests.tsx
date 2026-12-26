"use client";
import { useState } from "react";
import { Check, X } from "lucide-react";
import { authedRequest, errorMessage } from "../src/lib/auth";

export interface JoinRequest {
  userId: string;
  username: string;
  /** Asked with the view-only code: approving lets them look, not draw. */
  role?: "editor" | "viewer";
  requestedAt: string;
}

/** Live "someone wants to join" prompt for the room owner, on the canvas. */
export function JoinRequests({
  roomId,
  requests,
  onHandled,
}: {
  roomId: number;
  requests: JoinRequest[];
  onHandled: (userId: string) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!requests.length) return null;

  const decide = async (userId: string, decision: "approve" | "deny") => {
    setBusy(userId);
    setError(null);
    try {
      await authedRequest({
        method: "POST",
        url: `/room/${roomId}/requests/${encodeURIComponent(userId)}/${decision}`,
      });
      onHandled(userId);
    } catch (err) {
      setError(errorMessage(err, "Couldn't update the request"));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      // Below the presence avatars (see Canvas), which share the top right.
      className="fixed right-4 top-32 z-30 w-72 space-y-2 sm:right-6 sm:top-36 xl:top-24"
      role="region"
      aria-label="Join requests"
    >
      {requests.map((r) => (
        <div
          key={r.userId}
          className="animate-rise rounded-2xl border border-chalk/10 bg-panel/95 p-3 text-chalk shadow-2xl shadow-shade backdrop-blur"
        >
          <p className="text-sm">
            <span className="font-semibold">{r.username}</span>
            <span className="text-chalk-soft">
              {r.role === "viewer" ? " wants to view this room" : " wants to join this room"}
            </span>
          </p>
          <div className="mt-3 flex gap-2">
            <button
              onClick={() => decide(r.userId, "approve")}
              disabled={busy === r.userId}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-sun px-3 py-1.5 text-sm font-semibold text-ink transition-colors hover:bg-sun-light disabled:opacity-50"
            >
              <Check className="h-4 w-4" /> Approve
            </button>
            <button
              onClick={() => decide(r.userId, "deny")}
              disabled={busy === r.userId}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-chalk/20 px-3 py-1.5 text-sm font-semibold text-chalk/80 transition-colors hover:bg-chalk/10 disabled:opacity-50"
            >
              <X className="h-4 w-4" /> Deny
            </button>
          </div>
        </div>
      ))}
      {error && <p className="text-right text-xs text-mark-vermilion">{error}</p>}
    </div>
  );
}
