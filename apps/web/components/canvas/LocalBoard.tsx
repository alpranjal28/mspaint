import { Download, FolderOpen, HardDrive, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BackupError, type Contents, makeBackup, readBackup } from "../../draw/backup";
import type { LocalConnection, SaveProblem } from "../../draw/localConnection";
import { Modal } from "../ui/Modal";
import { InstallApp } from "./InstallApp";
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

const count = (n: number, one: string) => `${n.toLocaleString("en")} ${one}${n === 1 ? "" : "s"}`;

/** "draw-app-board-2026-12-26.json", by the local date. */
const backupName = () => {
  const d = new Date();
  const two = (n: number) => String(n).padStart(2, "0");
  return `draw-app-board-${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}.json`;
};

function AboutBoard({ conn, onClose }: { conn: LocalConnection; onClose: () => void }) {
  const problem = useProblem(conn);
  /** What's being confirmed: deleting the board, or replacing it with an opened file. */
  const [confirm, setConfirm] = useState<"delete" | { name: string; contents: Contents } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  // Not scrolling to it: on a small phone that would hide the title.
  useEffect(() => body.current?.focus({ preventScroll: true }), [confirm]);

  /** Runs one action at a time, and says what went wrong. */
  const run = async (what: string, failure: string, action: () => Promise<void>) => {
    if (busy) return;
    setBusy(what);
    setNote(null);
    try {
      await action();
    } catch (err) {
      const full = (err as { name?: string } | null)?.name === "QuotaExceededError";
      const text = err instanceof BackupError ? err.message : full ? "There isn’t enough space in this browser for that board." : failure;
      setNote({ text, bad: true });
    }
    setBusy(null);
  };

  const download = () =>
    run("Preparing", "The file couldn’t be made. Try again.", async () => {
      const { file, left } = await makeBackup(conn);
      const url = URL.createObjectURL(file);
      const a = document.createElement("a");
      a.href = url;
      a.download = backupName();
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNote({
        text: `Downloaded. Anyone with the file can open it.${left ? ` ${count(left, "damaged shape")} left out.` : ""}`,
        bad: false,
      });
    });

  // On success the canvas starts over with the new board, and this goes with it.
  const replace = (contents: Contents) => conn.replaceBoard(contents.shapes, contents.images);
  const open = (file: File) =>
    run("Reading", "That file couldn’t be opened. This board is as it was.", async () => {
      const contents = await readBackup(file);
      const here = await conn.loadShapes();
      // Nothing to lose, and nothing to say: open it straight away.
      if (!here.length && !contents.left && !conn.problem) await replace(contents);
      else setConfirm({ name: file.name, contents });
    });

  // A replace half-way through is safe, but its outcome should be seen.
  const close = () => {
    if (!busy) onClose();
  };
  const message = note && (
    <p
      role={note.bad ? "alert" : "status"}
      className={`mt-4 text-sm font-medium ${note.bad ? "text-vermilion-dark" : "text-ink-soft"}`}
    >
      {note.text}
    </p>
  );
  const cancel = (
    <button
      type="button"
      onClick={() => {
        setConfirm(null);
        setNote(null);
      }}
      disabled={!!busy}
      className="btn-ghost"
    >
      Keep this board
    </button>
  );

  if (confirm && confirm !== "delete") {
    const { name, contents } = confirm;
    return (
      <BoardDialog onClose={close} title="Replace this board?">
        <div ref={body} tabIndex={-1} className="focus:outline-none">
          <p className="break-words text-ink-soft">
            “{name}” has {count(contents.shapes.length, "shape")}
            {contents.images.length > 0 && ` and ${count(contents.images.length, "image")}`}. Opening it replaces
            everything on this board, in every tab. This can’t be undone.
          </p>
          {contents.left > 0 && (
            <p className="mt-2 text-sm text-ink-soft">{count(contents.left, "damaged shape")} in it will be left out.</p>
          )}
          {message}
          <div className="mt-6 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => run("Opening", "The file couldn’t be opened. This board is as it was.", () => replace(contents))}
              disabled={!!busy}
              className="btn-danger"
            >
              {busy === "Opening" ? "Opening" : "Replace board"}
            </button>
            {cancel}
            <button type="button" onClick={download} disabled={!!busy} className="btn-ghost">
              Download this one first
            </button>
          </div>
        </div>
      </BoardDialog>
    );
  }

  return (
    <BoardDialog onClose={close} title="Saved on this device">
      <div ref={body} tabIndex={-1} className="focus:outline-none">
        {confirm ? (
          <>
            <p className="text-ink-soft">Everything on this board goes, in every tab. This can’t be undone.</p>
            {message}
            <div className="mt-6 flex flex-wrap items-center gap-2">
              <button
                type="button"
                // The canvas starts over with an empty board.
                onClick={() => run("Deleting", "The board couldn’t be deleted. Try again.", () => conn.deleteBoard())}
                disabled={!!busy}
                className="btn-danger"
              >
                {busy ? "Deleting" : "Delete for good"}
              </button>
              {cancel}
            </div>
          </>
        ) : (
          <>
            <p className="text-ink-soft">
              This board lives in this browser. It isn’t sent to us, and it won’t show up on your other devices.
            </p>
            <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm text-ink-soft">
              <li>It isn’t encrypted: anyone using this browser profile can open it.</li>
              <li>Clearing this site’s data deletes it. Safari may also clear it after about a week without a visit.</li>
              <li>To keep it safe or move it to another device, download a copy and open the file there.</li>
              <li>To draw with other people, share a copy as a room.</li>
            </ul>
            <div className="mt-5 flex flex-wrap items-center gap-2">
              <button type="button" onClick={download} disabled={!!busy} className="btn-secondary">
                <Download className="h-4 w-4" />
                {busy === "Preparing" ? "Preparing" : "Download a copy"}
              </button>
              <button type="button" onClick={() => picker.current?.click()} disabled={!!busy} className="btn-secondary">
                <FolderOpen className="h-4 w-4" />
                {busy === "Reading" ? "Reading" : "Open a file"}
              </button>
              <InstallApp />
              <input
                ref={picker}
                type="file"
                accept=".json,application/json"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = ""; // picking the same file again counts
                  if (file) void open(file);
                }}
              />
            </div>
            {problem && (
              <p className="mt-3 text-sm font-medium text-vermilion-dark">
                Your latest changes aren’t saved yet, so they won’t be in the file.
              </p>
            )}
            {message}
            <div className="mt-6 flex flex-wrap items-center gap-2">
              <button type="button" onClick={close} disabled={!!busy} className="btn-primary">
                Back to drawing
              </button>
              <button
                type="button"
                onClick={() => {
                  setNote(null);
                  setConfirm("delete");
                }}
                disabled={!!busy}
                className="btn-ghost"
              >
                Delete board
              </button>
            </div>
          </>
        )}
      </div>
    </BoardDialog>
  );
}
