import { Share2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { type Copy, createSharedRoom, readCopy, type SharedRoom, uploadPictures } from "../../draw/share";
import type { LocalConnection } from "../../draw/localConnection";
import { ensureSession, errorMessage, getToken, redirectToAuth } from "../../src/lib/auth";
import { CodeButton } from "../ui/CodeButton";
import { Spinner } from "../ui/PageLoader";
import { BoardDialog, useProblem } from "./LocalBoard";

/** Back from signing in: opens the dialog again. It never shares by itself. */
const RETURN_TO = "/draw?share=1";

/** A local board's Share button, and the dialog that copies the board into a new room. */
export function ShareBoard({ conn }: { conn: LocalConnection }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("share") !== "1") return;
    setOpen(true);
    url.searchParams.delete("share"); // a reload shouldn't open it again
    window.history.replaceState(window.history.state, "", url);
  }, []);
  return (
    <>
      <button
        ref={trigger}
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        title="Share a copy as a room, to draw with others"
        className="flex h-9 items-center gap-1.5 rounded-full bg-sun px-3.5 text-sm font-semibold text-ink shadow-lg shadow-shade transition-colors hover:bg-sun-light"
      >
        <Share2 className="h-4 w-4" />
        Share
      </button>
      {open && (
        <ShareDialog
          conn={conn}
          onClose={() => {
            setOpen(false);
            trigger.current?.focus();
          }}
        />
      )}
    </>
  );
}

const count = (n: number, one: string) => `${n.toLocaleString("en")} ${one}${n === 1 ? "" : "s"}`;

function ShareDialog({ conn, onClose }: { conn: LocalConnection; onClose: () => void }) {
  const problem = useProblem(conn);
  // From what's stored: opening this dialog asks the server nothing.
  const [signedIn] = useState(() => !!getToken());
  const [copy, setCopy] = useState<Copy | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [room, setRoom] = useState<SharedRoom | null>(null);
  const [refused, setRefused] = useState(0);
  const [done, setDone] = useState(false);
  const sent = useRef(new Set<string>());
  const [sentCount, setSentCount] = useState(0);
  const body = useRef<HTMLDivElement>(null);

  // Only once there's nothing to type in: the name field focuses itself.
  useEffect(() => {
    if (!signedIn || done) body.current?.focus({ preventScroll: true });
  }, [signedIn, done]);
  useEffect(() => {
    let gone = false;
    readCopy(conn).then(
      (c) => !gone && setCopy(c),
      () => !gone && setError("Your board couldn’t be read. Close this and try again.")
    );
    return () => {
      gone = true;
    };
  }, [conn]);

  // Half-way through, the browser asks before the tab closes.
  const uploading = !!room && !done;
  useEffect(() => {
    if (!uploading) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [uploading]);

  const upload = async (to: SharedRoom, from: Copy) => {
    const skipped = await uploadPictures(to.id, from, sent.current, () => setSentCount(sent.current.size));
    setRefused((n) => n + skipped);
    setDone(true);
  };

  /** Makes the room, then sends the pictures. Again after a failure: only what's missing. */
  const share = async () => {
    if (!copy || busy) return;
    setBusy(true);
    setError(null);
    let made = room;
    try {
      if (!made) {
        // The session may have run out since this page opened.
        if (!(await ensureSession())) return redirectToAuth(RETURN_TO);
        made = await createSharedRoom(name.trim(), copy);
        setRoom(made);
      }
      await upload(made, copy);
    } catch (err) {
      const reason = err instanceof Error && made ? err.message : errorMessage(err, "The board couldn’t be shared");
      setError(reason);
    }
    setBusy(false);
  };

  // While it's going, closing would lose track of the pictures still to go.
  const close = () => {
    if (!busy) onClose();
  };

  if (done && room) {
    return (
      <BoardDialog title="Your room is ready" onClose={onClose}>
        <div ref={body} tabIndex={-1} className="focus:outline-none">
          <p className="text-ink-soft">
            Send a code to the people you want in “{room.slug}”. You approve each one before they see anything.
          </p>
          <div className="mt-4 space-y-2">
            <CodeButton label="Can edit" code={room.shareCode} />
            <CodeButton label="View only" code={room.viewCode} />
          </div>
          {refused > 0 && (
            <p className="mt-3 text-sm text-ink-soft">{count(refused, "image")} couldn’t be added to the room.</p>
          )}
          <div className="mt-6 flex flex-wrap items-center gap-2">
            <a href={`/room/${room.id}`} className="btn-primary">
              Open the room
            </a>
            <button type="button" onClick={onClose} className="btn-ghost">
              Stay here
            </button>
          </div>
        </div>
      </BoardDialog>
    );
  }

  const blocked = !copy || !!copy.refusal;
  return (
    <BoardDialog title="Share a copy" onClose={close}>
      <div ref={body} tabIndex={-1} className="focus:outline-none">
        {!copy ? (
          !error && (
            <p className="flex items-center gap-2 text-ink-soft" role="status">
              <Spinner className="h-4 w-4" /> Reading your board
            </p>
          )
        ) : copy.refusal ? (
          <p className="text-ink-soft">{copy.refusal}</p>
        ) : (
          <>
            <p className="text-ink-soft">
              This uploads {count(copy.shapes.length, "shape")}
              {copy.pictures.length > 0 && ` and ${count(copy.pictures.length, "image")}`} to a new room. Only you can
              open it until you give someone a code and approve them.
            </p>
            <p className="mt-2 text-sm text-ink-soft">
              It’s a copy: this board stays here, and later changes to one don’t reach the other.
            </p>
            {copy.left > 0 && (
              <p className="mt-2 text-sm text-ink-soft">{count(copy.left, "damaged shape")} will be left out.</p>
            )}
            {problem && (
              <p className="mt-2 text-sm font-medium text-vermilion-dark">
                Your latest changes aren’t saved yet, so they won’t be in the copy.
              </p>
            )}
          </>
        )}

        <form
          className="mt-5"
          onSubmit={(e) => {
            e.preventDefault();
            void share();
          }}
        >
          {signedIn && !blocked && !room && (
            <>
              <label htmlFor="share-name" className="field-label">
                Name the room
              </label>
              <input
                id="share-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="sprint-planning"
                autoFocus
                autoComplete="off"
                required
                minLength={3}
                maxLength={20}
                className="field w-full"
              />
            </>
          )}
          {room && copy && (
            <p className="text-sm font-medium" role="status">
              {sentCount} of {count(copy.pictures.length, "image")} uploaded
            </p>
          )}
          {error && (
            <div role="alert" className="mt-3 text-sm font-medium text-vermilion-dark">
              <p>{error}</p>
              {room && <p>The room is there, but some images are missing from it.</p>}
            </div>
          )}
          <div className="mt-5 flex flex-wrap items-center gap-2">
            {!blocked &&
              (signedIn || room ? (
                <button type="submit" disabled={busy || (!room && name.trim().length < 3)} className="btn-primary">
                  {busy ? (
                    <>
                      <Spinner className="h-4 w-4" /> Sharing
                    </>
                  ) : room ? (
                    "Retry"
                  ) : (
                    "Share"
                  )}
                </button>
              ) : (
                <button type="button" onClick={() => redirectToAuth(RETURN_TO)} className="btn-primary">
                  Sign in to share
                </button>
              ))}
            {room && !busy && (
              <a href={`/room/${room.id}`} className="btn-ghost">
                Open the room anyway
              </a>
            )}
            <button type="button" onClick={close} disabled={busy} className="btn-ghost">
              {blocked ? "Back to drawing" : "Cancel"}
            </button>
          </div>
        </form>
      </div>
    </BoardDialog>
  );
}
