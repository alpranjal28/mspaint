import { HardDrive, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { LocalConnection, SaveProblem } from "../../draw/localConnection";
import { Modal } from "../ui/Modal";
import { changes, type SyncState } from "./ConnectionBanner";

export function useProblem(conn: LocalConnection): SaveProblem | null {
  const [problem, setProblem] = useState(conn.problem);
  useEffect(() => {
    const read = () => setProblem(conn.problem);
    read();
    return conn.subscribe(read);
  }, [conn]);
  return problem;
}

/** Shown while changes can't be saved to this browser. They're retried meanwhile. */
export function SaveProblemNotice({ conn, sync }: { conn: LocalConnection; sync: SyncState }) {
  const problem = useProblem(conn);
  if (!problem) return null;
  const waiting = sync.pending === 1 ? "1 change isn’t saved." : `${changes(sync.pending || 0)} aren’t saved.`;
  return (
    <div
      role="alert"
      className="pointer-events-auto flex max-w-lg items-center gap-3 rounded-2xl bg-sun px-3 py-2 text-sm text-ink shadow-2xl shadow-shade"
    >
      <TriangleAlert className="h-5 w-5 shrink-0" aria-hidden />
      <div className="min-w-0">
        <p className="font-semibold">
          {problem === "full" ? "This browser is out of space." : "This browser isn’t saving your board."}
          {sync.pending > 0 && ` ${waiting}`}
        </p>
        <p className="text-ink/75">
          {problem === "full"
            ? "Keep this tab open and free some space, or erase something large. We’ll keep trying."
            : "Keep this tab open and export your drawing to be safe. We’ll keep trying."}
        </p>
      </div>
    </div>
  );
}

/**
 * A local board's status, in place of "Live": says it's saved on this
 * device, and opens what that means, with the way to delete the board.
 */
export function LocalStatus({
  conn,
  sync,
  className = "",
}: {
  conn: LocalConnection;
  sync: SyncState;
  className?: string;
}) {
  const problem = useProblem(conn);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const label = problem ? "Not saved" : sync.pending > 0 && sync.stale ? "Saving…" : "Saved on this device";
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  return (
    <>
      <button
        ref={trigger}
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`${label}. About this board`}
        aria-haspopup="dialog"
        title={`${label}: about this board`}
        className={`flex h-9 min-w-9 shrink-0 items-center justify-center gap-2 rounded-lg px-2 text-xs font-medium text-chalk-soft transition-colors hover:bg-chalk/10 hover:text-chalk sm:h-10 sm:rounded-xl lg:px-3 ${className}`}
      >
        <span className="relative">
          <HardDrive className="h-[18px] w-[18px]" strokeWidth={2.25} />
          <span
            className={`absolute -right-1 -top-1 h-2 w-2 rounded-full ${label === "Saved on this device" ? "bg-mint" : "bg-sun"}`}
          />
        </span>
        <span className="hidden wider:inline">{label}</span>
      </button>
      {open && <AboutBoard conn={conn} onClose={close} />}
    </>
  );
}

/**
 * A dialog over the board. Keys stay in it: on the board, Delete and the
 * letters do things. In a portal, as the bars' blur would trap it in them.
 */
export function BoardDialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return createPortal(
    <div
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") onClose();
      }}
    >
      <Modal open onClose={onClose} title={title}>
        {children}
      </Modal>
    </div>,
    document.body
  );
}

function AboutBoard({ conn, onClose }: { conn: LocalConnection; onClose: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => body.current?.focus(), [confirm]);

  const remove = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await conn.deleteBoard(); // the canvas starts over with an empty board
    } catch {
      setBusy(false);
      setFailed(true);
    }
  };

  return (
    <BoardDialog onClose={onClose} title="Saved on this device">
        <div ref={body} tabIndex={-1} className="focus:outline-none">
          <p className="text-ink-soft">
            This board lives in this browser. It isn’t sent to us, and it won’t show up on your other devices.
          </p>
          <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm text-ink-soft">
            <li>It isn’t encrypted: anyone using this browser profile can open it.</li>
            <li>Clearing this site’s data deletes it. Safari may also clear it after about a week without a visit.</li>
            <li>To draw with other people, share a copy as a room.</li>
          </ul>
          <div className="mt-6 flex flex-wrap items-center gap-2">
            {confirm ? (
              <>
                <button type="button" onClick={remove} disabled={busy} className="btn-danger">
                  {busy ? "Deleting" : "Delete for good"}
                </button>
                <button type="button" onClick={() => setConfirm(false)} disabled={busy} className="btn-ghost">
                  Keep
                </button>
                <p className="w-full text-sm text-ink-soft">
                  Everything on this board goes, in every tab. This can’t be undone.
                </p>
              </>
            ) : (
              <>
                <button type="button" onClick={onClose} className="btn-primary">
                  Back to drawing
                </button>
                <button type="button" onClick={() => setConfirm(true)} className="btn-ghost">
                  Delete board
                </button>
              </>
            )}
            {failed && (
              <p role="alert" className="w-full text-sm font-medium text-vermilion-dark">
                The board couldn’t be deleted. Try again.
              </p>
            )}
          </div>
        </div>
    </BoardDialog>
  );
}
