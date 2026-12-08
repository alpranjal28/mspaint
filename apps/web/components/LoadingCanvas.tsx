"use client";
import { useEffect, useState } from "react";
import { WS_BACKEND_URL } from "../config";
import {
  authedRequest,
  ensureSession,
  redirectToAuth,
  useRequireAuth,
} from "../src/lib/auth";
import Canvas from "./Canvas";

const MESSAGES = [
  "sharpening pencils",
  "mixing colors",
  "stretching the canvas",
  "rinsing brushes",
  "unrolling paper",
  "finding the good eraser",
  "warming up the ink",
  "laying out the palette",
];

type Phase = "connecting" | "waiting" | "open" | "failed" | "denied" | "removed";

export default function LoadingCanvas({ roomId }: { roomId: number }) {
  const gate = useRequireAuth();
  const [socket, setSocket] = useState<WebSocket | null>(null);
  const [phase, setPhase] = useState<Phase>("connecting");
  const [role, setRole] = useState<"editor" | "viewer">("editor");
  const [attempt, setAttempt] = useState(0);
  const [loadingText, setLoadingText] = useState(MESSAGES[0]!);

  useEffect(() => {
    setLoadingText(MESSAGES[Math.floor(Math.random() * MESSAGES.length)]!);
  }, []);

  useEffect(() => {
    if (gate !== "allowed") return;
    let ws: WebSocket | null = null;
    let cancelled = false;
    setPhase("connecting");

    // Use a token that's valid right now; the WS server closes on bad tokens
    // without telling us why, which used to leave this screen spinning forever.
    ensureSession().then((token) => {
      if (cancelled) return;
      if (!token) return redirectToAuth();

      ws = new WebSocket(`${WS_BACKEND_URL}?token=${encodeURIComponent(token)}`);
      let opened = false;
      let ended = false; // denied or removed: don't show "lost connection"
      ws.onopen = () => {
        opened = true;
        ws!.send(JSON.stringify({ type: "subscribe", roomId }));
      };
      // Only show the canvas once the server has accepted us into the room.
      // (Game replaces this handler once the canvas mounts.)
      ws.onmessage = (e) => {
        let data: { type?: string; roomId?: unknown; role?: unknown };
        try {
          data = JSON.parse(e.data);
        } catch {
          return;
        }
        if (Number(data.roomId) !== roomId) return;
        if (data.type === "subscribed") {
          setRole(data.role === "viewer" ? "viewer" : "editor");
          setSocket(ws);
          setPhase("open");
        } else if (data.type === "subscribe-pending") {
          setPhase("waiting"); // stays connected; "subscribed" arrives on approval
        } else if (data.type === "subscribe-error") {
          ended = true;
          setPhase("denied");
          ws!.close();
        }
      };
      ws.onerror = (e) => console.log("Websocket error:", e);
      ws.onclose = (e) => {
        if (cancelled || ended) return;
        if (e.code === 4003) {
          // The owner removed us (or deleted the room) mid-session.
          ended = true;
          setSocket(null);
          setPhase("removed");
          return;
        }
        setSocket(null);
        setPhase("failed");
        if (!opened) console.log("WS closed before opening for room", roomId);
      };
    });

    return () => {
      cancelled = true;
      ws?.close();
    };
  }, [gate, roomId, attempt]);

  if (socket && phase === "open") return <Canvas roomId={roomId} socket={socket} initialRole={role} />;

  return (
    <div className="bg-dots-dark grid h-screen place-items-center px-6 text-white">
      {phase === "waiting" ? (
        <div className="max-w-sm text-center" role="status" aria-live="polite">
          <span className="mx-auto mb-6 block h-3 w-3 animate-ping rounded-full bg-sun" />
          <p className="font-display text-5xl">Knock, knock.</p>
          <p className="mt-3 text-white/60">
            Your request to join is with the room’s owner. You’ll be let in
            automatically as soon as they approve it.
          </p>
          <div className="mt-8 flex justify-center gap-3">
            <a href="/room" className="btn border-white/30 text-white hover:bg-white/10">
              Back to rooms
            </a>
            <button
              onClick={async () => {
                try {
                  await authedRequest({ method: "POST", url: `/room/${roomId}/leave` });
                } finally {
                  window.location.href = "/room";
                }
              }}
              className="btn border-white/30 text-white hover:bg-white/10"
            >
              Cancel request
            </button>
          </div>
        </div>
      ) : phase === "removed" ? (
        <div className="max-w-sm text-center">
          <p className="font-display text-5xl">You’ve been removed.</p>
          <p className="mt-3 text-white/60">
            The owner removed you from this room, or deleted it.
          </p>
          <div className="mt-8 flex justify-center">
            <a href="/room" className="btn border-white bg-sun text-ink hover:bg-white">
              Back to rooms
            </a>
          </div>
        </div>
      ) : phase === "denied" ? (
        <div className="max-w-sm text-center">
          <p className="font-display text-5xl">Not your room (yet).</p>
          <p className="mt-3 text-white/60">
            You haven’t joined this room. Ask its owner for the share code, then use
            “Join with code” on your rooms page.
          </p>
          <div className="mt-8 flex justify-center">
            <a href="/room" className="btn border-white bg-sun text-ink hover:bg-white">
              Back to rooms
            </a>
          </div>
        </div>
      ) : phase === "failed" ? (
        <div className="max-w-sm text-center">
          <p className="font-display text-5xl">Lost the line.</p>
          <p className="mt-3 text-white/60">
            We couldn’t reach this room’s live session. Check your connection and try again.
          </p>
          <div className="mt-8 flex justify-center gap-3">
            <a href="/room" className="btn border-white/30 text-white hover:bg-white/10">
              Back to rooms
            </a>
            <button
              onClick={() => setAttempt((a) => a + 1)}
              className="btn border-white bg-sun text-ink hover:bg-white"
            >
              Retry
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-center" role="status" aria-live="polite">
          <svg viewBox="0 0 240 60" className="w-56" aria-hidden>
            <path
              d="M10 40 C 40 10, 70 55, 100 30 S 160 10, 190 35 S 225 45, 232 22"
              fill="none"
              stroke="#FFC53D"
              strokeWidth="5"
              strokeLinecap="round"
              strokeDasharray="300"
              strokeDashoffset="300"
              className="animate-draw [animation-iteration-count:infinite]"
            />
          </svg>
          <p className="mt-6 font-display text-5xl italic">{loadingText}</p>
          <p className="eyebrow mt-3 !text-white/50">Joining room {roomId}</p>
        </div>
      )}
    </div>
  );
}
