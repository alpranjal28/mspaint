"use client";
import { useEffect, useRef, useState } from "react";
import type { LinkState } from "../draw/connection";
import { LOCAL_ROOM, LocalConnection } from "../draw/localConnection";
import { registerOffline } from "../src/lib/install";
import Canvas from "./Canvas";
import { Spinner } from "./ui/PageLoader";

/** The board kept in this browser: the same canvas as a room, on a LocalConnection. */
export default function LocalCanvas() {
  const [conn, setConn] = useState<LocalConnection | null>(null);
  const [phase, setPhase] = useState<LinkState>("connecting");
  // Counts up to start over: a retry, or a new board after a delete or an opened file.
  const [attempt, setAttempt] = useState(0);
  const opened = useRef(false);

  useEffect(registerOffline, []);

  useEffect(() => {
    const c = new LocalConnection();
    setConn(c);
    setPhase("connecting");
    const off = c.subscribe(setPhase);
    c.fitOnLoad = opened.current;
    c.onReset = ({ replaced }) => {
      opened.current = replaced;
      setAttempt((a) => a + 1);
    };
    c.start();
    return () => {
      off();
      c.stop();
    };
  }, [attempt]);

  // Keyed: a fresh board gets a fresh canvas, with no history from the old one.
  if (conn && phase === "open") return <Canvas key={attempt} roomId={LOCAL_ROOM} conn={conn} />;

  return (
    <main className="bg-dots-board grid h-dvh place-items-center px-6 text-chalk">
      {phase === "failed" ? (
        <div className="max-w-sm text-center" role="alert">
          <h1 className="font-display text-5xl">Nowhere to draw.</h1>
          <p className="mt-3 text-chalk-soft">
            This browser isn’t letting us store anything, so your drawing would be lost. Private windows and
            blocked site data often cause this.
          </p>
          <div className="mt-8 flex justify-center gap-3">
            <a href="/signin" className="btn border-chalk/30 text-chalk hover:bg-chalk/10">
              Sign in instead
            </a>
            <button
              type="button"
              onClick={() => setAttempt((a) => a + 1)}
              className="btn border-chalk bg-sun text-ink hover:bg-sun-light"
            >
              Retry
            </button>
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-3 text-chalk-soft" role="status" aria-live="polite">
          <Spinner />
          <span className="text-sm font-medium">Opening your board…</span>
        </div>
      )}
    </main>
  );
}
