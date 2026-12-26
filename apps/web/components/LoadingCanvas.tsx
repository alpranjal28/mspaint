"use client";
import { useEffect, useState } from "react";
import { RoomConnection, type LinkState } from "../draw/connection";
import { authedRequest, useRequireAuth } from "../src/lib/auth";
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

export default function LoadingCanvas({ roomId }: { roomId: number }) {
  const gate = useRequireAuth();
  const [conn, setConn] = useState<RoomConnection | null>(null);
  const [phase, setPhase] = useState<LinkState>("connecting");
  // Once in, the canvas stays up through drops: the connection reconnects
  // underneath it and the canvas says what's going on.
  const [entered, setEntered] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [loadingText, setLoadingText] = useState(MESSAGES[0]!);

  useEffect(() => {
    setLoadingText(MESSAGES[Math.floor(Math.random() * MESSAGES.length)]!);
  }, []);

  useEffect(() => {
    if (gate !== "allowed") return;
    const c = new RoomConnection(roomId);
    setConn(c);
    setEntered(false);
    setPhase("connecting");
    const off = c.subscribe((state) => {
      setPhase(state);
      if (state === "open") setEntered(true);
    });
    c.start();
    return () => {
      off();
      c.stop();
    };
  }, [gate, roomId, attempt]);

  if (conn && entered && (phase === "open" || phase === "reconnecting")) {
    return <Canvas roomId={roomId} conn={conn} initialRole={conn.role} />;
  }

  return (
    <div className="bg-dots-board grid h-screen place-items-center px-6 text-chalk">
      {phase === "waiting" ? (
        <div className="max-w-sm text-center" role="status" aria-live="polite">
          <span className="mx-auto mb-6 block h-3 w-3 animate-ping rounded-full bg-sun" />
          <p className="font-display text-5xl">Knock, knock.</p>
          <p className="mt-3 text-chalk-soft">
            Your request to join is with the room’s owner. You’ll be let in
            automatically as soon as they approve it.
          </p>
          <div className="mt-8 flex justify-center gap-3">
            <a href="/room" className="btn border-chalk/30 text-chalk hover:bg-chalk/10">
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
              className="btn border-chalk/30 text-chalk hover:bg-chalk/10"
            >
              Cancel request
            </button>
          </div>
        </div>
      ) : phase === "removed" ? (
        <div className="max-w-sm text-center">
          <p className="font-display text-5xl">You’ve been removed.</p>
          <p className="mt-3 text-chalk-soft">
            The owner removed you from this room, or deleted it.
          </p>
          <div className="mt-8 flex justify-center">
            <a href="/room" className="btn border-chalk bg-sun text-ink hover:bg-sun-light">
              Back to rooms
            </a>
          </div>
        </div>
      ) : phase === "denied" ? (
        <div className="max-w-sm text-center">
          <p className="font-display text-5xl">Not your room (yet).</p>
          <p className="mt-3 text-chalk-soft">
            You haven’t joined this room. Ask its owner for the share code, then use
            “Join with code” on your rooms page.
          </p>
          <div className="mt-8 flex justify-center">
            <a href="/room" className="btn border-chalk bg-sun text-ink hover:bg-sun-light">
              Back to rooms
            </a>
          </div>
        </div>
      ) : phase === "failed" ? (
        <div className="max-w-sm text-center">
          <p className="font-display text-5xl">Lost the line.</p>
          <p className="mt-3 text-chalk-soft">
            We couldn’t reach this room’s live session. Check your connection and try again.
          </p>
          <div className="mt-8 flex justify-center gap-3">
            <a href="/room" className="btn border-chalk/30 text-chalk hover:bg-chalk/10">
              Back to rooms
            </a>
            <button
              onClick={() => setAttempt((a) => a + 1)}
              className="btn border-chalk bg-sun text-ink hover:bg-sun-light"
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
          <p className="eyebrow mt-3 !text-chalk-faint">Joining room {roomId}</p>
        </div>
      )}
    </div>
  );
}
