"use client";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { AtSign, Check, MessageCircle, RotateCcw, Trash2, X } from "lucide-react";
import type { Person, RoomComment } from "../draw/http";
import { Spinner } from "./ui/PageLoader";

/** "just now", "5m", "3h", "2d", then the date. */
function ago(iso: string): string {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d ago`;
  return new Date(iso).toLocaleDateString();
}

export type Thread = { root: RoomComment; replies: RoomComment[] };

/** Who can be @mentioned, and who's reading. */
const People = createContext<{
  people: Person[];
  me: { id: string } | null;
  /** Comments of mine the room hasn't confirmed yet, and whether we're offline. */
  pending?: Set<string>;
  offline?: boolean;
}>({ people: [], me: null });

/** The "@part" being typed just before the caret, if any. */
function mentionQuery(text: string, caret: number): { start: number; query: string } | null {
  const m = /(^|\s)@([^@\n]{0,20})$/.exec(text.slice(0, caret));
  return m ? { start: caret - m[2]!.length - 1, query: m[2]! } : null;
}

/** A comment's text with its @mentions picked out (yours stand out more). */
function MentionText({ c }: { c: RoomComment }) {
  const { me } = useContext(People);
  const mentions = c.mentions ?? [];
  if (!mentions.length) return <>{c.body}</>;
  // Longest names first, so "@Ann Lee" wins over "@Ann".
  const byName = [...mentions].sort((a, b) => b.username.length - a.username.length);
  const out: ReactNode[] = [];
  let rest = c.body;
  let key = 0;
  while (rest) {
    let at = -1;
    let who: Person | undefined;
    for (const p of byName) {
      const i = rest.indexOf(`@${p.username}`);
      if (i >= 0 && (at < 0 || i < at)) {
        at = i;
        who = p;
      }
    }
    if (!who) {
      out.push(rest);
      break;
    }
    if (at > 0) out.push(rest.slice(0, at));
    const mine = who.id === me?.id;
    out.push(
      <span
        key={key++}
        className={mine ? "rounded bg-sun px-1 font-semibold text-ink" : "font-semibold text-mark-sun"}
        data-mention={who.id}
      >
        @{who.username}
      </span>
    );
    rest = rest.slice(at + who.username.length + 1);
  }
  return <>{out}</>;
}

/** Roots with their replies, newest thread first. Replies whose root is gone are dropped. */
export function threadsOf(comments: RoomComment[]): Thread[] {
  const byRoot = new Map<string, Thread>();
  for (const c of comments) if (!c.parentId) byRoot.set(c.id, { root: c, replies: [] });
  for (const c of comments) if (c.parentId) byRoot.get(c.parentId)?.replies.push(c);
  return [...byRoot.values()].sort((a, b) => b.root.createdAt.localeCompare(a.root.createdAt));
}

/**
 * A comment box: Enter posts, Shift+Enter is a new line, Esc cancels. The
 * text stays until the server has it, so nothing typed is lost to a failure.
 */
function Composer({
  label,
  placeholder,
  autoFocus,
  onPost,
  onCancel,
}: {
  label: string;
  placeholder: string;
  autoFocus?: boolean;
  onPost: (body: string, mentions: string[]) => Promise<void>;
  onCancel?: () => void;
}) {
  const { people, me } = useContext(People);
  const [body, setBody] = useState("");
  // People picked from the @ list: their ids, by the name inserted.
  const [picked, setPicked] = useState<Map<string, string>>(new Map());
  const [query, setQuery] = useState<{ start: number; query: string } | null>(null);
  const [hi, setHi] = useState(0);
  const matches = query
    ? people
        .filter((p) => p.id !== me?.id && p.username.toLowerCase().includes(query.query.toLowerCase()))
        .sort(
          (a, b) =>
            Number(!a.username.toLowerCase().startsWith(query.query.toLowerCase())) -
            Number(!b.username.toLowerCase().startsWith(query.query.toLowerCase()))
        )
        .slice(0, 6)
    : [];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  // Opened by a click on the canvas, whose mousedown moves focus after this
  // mounts: focus on the next tick instead (Game's text editor does the same).
  useEffect(() => {
    if (!autoFocus) return;
    const t = window.setTimeout(() => box.current?.focus(), 0);
    return () => clearTimeout(t);
  }, [autoFocus]);
  const post = async () => {
    if (!body.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      // Only people still named in the text: deleting "@bob" un-mentions him.
      const mentions = [...picked].filter(([, name]) => body.includes(`@${name}`)).map(([id]) => id);
      await onPost(body.trim(), mentions);
      setBody("");
      setPicked(new Map());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't post that");
    } finally {
      setBusy(false);
    }
  };
  const choose = (p: Person) => {
    if (!query) return;
    const caret = box.current?.selectionStart ?? body.length;
    const insert = `@${p.username} `;
    const next = body.slice(0, query.start) + insert + body.slice(caret);
    setBody(next);
    setPicked((m) => new Map(m).set(p.id, p.username));
    setQuery(null);
    caretTo.current = query.start + insert.length;
  };
  // After the name goes in, the caret goes after it, before any more typing.
  const caretTo = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (caretTo.current === null) return;
    box.current?.focus();
    box.current?.setSelectionRange(caretTo.current, caretTo.current);
    caretTo.current = null;
  }, [body]);
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (matches.length) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setHi((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        choose(matches[Math.min(hi, matches.length - 1)]!);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setQuery(null);
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      post();
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (body) setBody("");
      else onCancel?.();
    }
  };
  return (
    <div className="relative space-y-2">
      <textarea
        aria-label={label}
        value={body}
        onChange={(e) => {
          setBody(e.target.value);
          setQuery(mentionQuery(e.target.value, e.target.selectionStart));
          setHi(0);
        }}
        onBlur={() => window.setTimeout(() => setQuery(null), 150)}
        aria-autocomplete="list"
        aria-expanded={matches.length > 0}
        ref={box}
        onKeyDown={onKey}
        rows={body.includes("\n") ? 3 : 2}
        maxLength={2000}
        placeholder={placeholder}
        className="block w-full resize-none rounded-xl border border-chalk/15 bg-chalk/5 px-3 py-2 text-sm text-chalk placeholder:text-chalk-faint focus:border-mark-sun focus:outline-none"
      />
      {matches.length > 0 && (
        <ul
          role="listbox"
          aria-label="Mention someone"
          className="absolute inset-x-0 top-full z-10 mt-1 overflow-hidden rounded-xl border border-chalk/10 bg-panel p-1 shadow-2xl shadow-shade"
        >
          {matches.map((p, i) => (
            <li
              key={p.id}
              role="option"
              aria-selected={i === hi}
              // mousedown, not click: before the textarea's blur closes the list.
              onMouseDown={(e) => {
                e.preventDefault();
                choose(p);
              }}
              onMouseEnter={() => setHi(i)}
              className={`flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm ${
                i === hi ? "bg-chalk/10 text-chalk" : "text-chalk/75"
              }`}
            >
              <AtSign className="h-3.5 w-3.5 text-mark-sun" /> {p.username}
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="text-xs text-mark-vermilion">
          {error}
        </p>
      )}
      {(body.trim() || onCancel) && (
        <div className="flex justify-end gap-2">
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="rounded-lg px-2.5 py-1 text-xs font-semibold text-chalk/70 hover:bg-chalk/10 hover:text-chalk"
            >
              Cancel
            </button>
          )}
          <button
            type="button"
            onClick={post}
            disabled={!body.trim() || busy}
            className="flex items-center gap-1.5 rounded-lg bg-sun px-3 py-1 text-xs font-semibold text-ink transition-colors hover:bg-sun-light disabled:opacity-40"
          >
            {busy && <Spinner className="h-3 w-3" />} Post
          </button>
        </div>
      )}
    </div>
  );
}

/** One comment: who, when, what, and a guarded delete for those allowed. */
function CommentRow({
  c,
  canDelete,
  onDelete,
}: {
  c: RoomComment;
  canDelete: boolean;
  onDelete: () => Promise<void>;
}) {
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { pending, offline } = useContext(People);
  const waiting = !!pending?.has(c.id);
  return (
    <li className="group" data-pending={waiting || undefined}>
      <p className="flex items-baseline gap-2 text-xs">
        <span className="font-semibold text-chalk">{c.author.username}</span>
        {waiting ? (
          <span className="text-mark-sun" title="It's saved here and goes to the room as soon as it can">
            {offline ? "Waiting for the connection" : "Sending…"}
          </span>
        ) : (
          <span className="text-chalk-faint">{ago(c.createdAt)}</span>
        )}
        {canDelete && !confirm && !waiting && (
          <button
            type="button"
            onClick={() => setConfirm(true)}
            className="ml-auto rounded p-0.5 text-chalk-faint opacity-0 transition-opacity hover:text-mark-vermilion focus:opacity-100 group-hover:opacity-100"
            aria-label={`Delete ${c.author.username}'s comment`}
            title={c.parentId ? "Delete" : "Delete the thread"}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
      </p>
      <p className="mt-0.5 whitespace-pre-wrap break-words text-sm text-chalk/85">
        <MentionText c={c} />
      </p>
      {confirm && (
        <p className="mt-1 flex items-center gap-2 text-xs">
          <span className="text-chalk-soft">{c.parentId ? "Delete this reply?" : "Delete the thread and its replies?"}</span>
          <button
            type="button"
            onClick={() => onDelete().catch((e) => setError(e instanceof Error ? e.message : "Couldn't delete it"))}
            className="rounded-md bg-vermilion-dark px-2 py-0.5 font-semibold text-white"
          >
            Delete
          </button>
          <button type="button" onClick={() => setConfirm(false)} className="rounded-md px-2 py-0.5 text-chalk/70 hover:bg-chalk/10">
            Keep
          </button>
        </p>
      )}
      {error && <p className="text-xs text-mark-vermilion">{error}</p>}
    </li>
  );
}

function ThreadCard({
  thread,
  where,
  gone,
  active,
  fresh,
  me,
  onFocus,
  onReply,
  onResolve,
  onDelete,
}: {
  thread: Thread;
  where: string;
  gone: boolean;
  active: boolean;
  /** It mentions you, and you hadn't seen it when the panel opened. */
  fresh: boolean;
  me: { id: string; owner: boolean } | null;
  onFocus: () => void;
  onReply: (body: string, mentions: string[]) => Promise<void>;
  onResolve: (resolved: boolean) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}) {
  const ref = useRef<HTMLElement>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [active]);
  const { root } = thread;
  const canDelete = (c: RoomComment) => !!me && (me.owner || c.author.id === me.id);
  const resolve = async () => {
    setBusy(true);
    await onResolve(!root.resolved).catch(() => {});
    setBusy(false);
  };
  return (
    <article
      ref={ref}
      aria-label={`Comment on ${where}`}
      className={`rounded-xl border p-3 transition-colors ${
        active ? "border-mark-sun bg-chalk/[0.06]" : "border-chalk/10"
      } ${root.resolved ? "opacity-60" : ""}`}
    >
      <div className="mb-2 flex items-center gap-2">
        <button
          type="button"
          onClick={onFocus}
          disabled={gone}
          className="min-w-0 flex-1 truncate text-left text-xs font-semibold text-chalk-soft hover:text-chalk disabled:hover:text-chalk-soft"
          title={gone ? "The shape was deleted. Undo brings it back." : "Show it on the canvas"}
        >
          {gone ? "Deleted shape" : where}
        </button>
        {fresh && (
          <span className="shrink-0 rounded-full bg-vermilion-dark px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
            Mentions you
          </span>
        )}
        <button
          type="button"
          onClick={resolve}
          disabled={busy}
          className={`flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold transition-colors ${
            root.resolved ? "text-chalk/70 hover:bg-chalk/10" : "text-mark-mint hover:bg-mint/15"
          }`}
          title={root.resolved ? "Open the thread again" : "Mark as done: the pin goes away"}
        >
          {root.resolved ? <RotateCcw className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />}
          {root.resolved ? "Reopen" : "Resolve"}
        </button>
      </div>
      <ul className="space-y-2.5">
        {[root, ...thread.replies].map((c) => (
          <CommentRow key={c.id} c={c} canDelete={canDelete(c)} onDelete={() => onDelete(c.id)} />
        ))}
      </ul>
      {root.resolved ? (
        <p className="mt-2 text-xs text-chalk-faint">
          Resolved{root.resolvedBy ? ` by ${root.resolvedBy}` : ""}
          {root.resolvedAt ? `, ${ago(root.resolvedAt)}` : ""}
        </p>
      ) : (
        <div className="mt-2.5">
          <Composer label={`Reply on ${where}`} placeholder="Reply" onPost={onReply} />
        </div>
      )}
    </article>
  );
}

/**
 * Comments pinned to shapes: a side panel on the canvas. Threads open and
 * resolved, a box for a new comment on the shape just clicked, and replies.
 */
export function CommentsPanel({
  comments,
  loaded,
  me,
  people,
  pending,
  offline = false,
  error,
  onDismissError,
  fresh,
  missing,
  active,
  draft,
  hint,
  showResolved,
  describe,
  onFocus,
  onPost,
  onResolve,
  onDelete,
  onCancelDraft,
  onToggleResolved,
  onClose,
  className = "",
}: {
  comments: RoomComment[];
  loaded: boolean;
  me: { id: string; owner: boolean } | null;
  people: Person[];
  /** Comments of mine not yet confirmed by the room (outbox). */
  pending?: Set<string>;
  offline?: boolean;
  /** A queued write the room refused. */
  error?: string | null;
  onDismissError?: () => void;
  /** Comments that mention you, new since the panel opened. */
  fresh: Set<string>;
  /** Shapes that are gone (erased); their threads stay. */
  missing: Set<string>;
  /** The shape whose threads are highlighted. */
  active: string | null;
  /** The shape a new comment is being written on. */
  draft: string | null;
  hint: string | null;
  showResolved: boolean;
  describe: (shapeId: string) => string | null;
  onFocus: (shapeId: string) => void;
  onPost: (body: string, to: { shapeId: string } | { parentId: string }, mentions: string[]) => Promise<void>;
  onResolve: (id: string, resolved: boolean) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onCancelDraft: () => void;
  onToggleResolved: () => void;
  onClose: () => void;
  className?: string;
}) {
  const threads = threadsOf(comments);
  const open = threads.filter((t) => !t.root.resolved);
  const resolved = threads.filter((t) => t.root.resolved);
  const shown = showResolved ? [...open, ...resolved] : open;
  const where = (shapeId: string) => describe(shapeId) ?? "Deleted shape";
  return (
    <People.Provider value={{ people, me, pending, offline }}>
    <aside
      role="region"
      aria-label="Comments"
      className={`flex flex-col overflow-hidden rounded-2xl border border-chalk/10 bg-panel/95 text-chalk shadow-2xl shadow-shade backdrop-blur ${className}`}
    >
      <header className="flex items-center gap-2 border-b border-chalk/10 px-3 py-2.5">
        <MessageCircle className="h-4 w-4 text-mark-sun" />
        <h2 className="text-sm font-semibold">
          Comments <span className="font-normal text-chalk-faint">{open.length}</span>
        </h2>
        <button
          type="button"
          onClick={onToggleResolved}
          aria-pressed={showResolved}
          className={`ml-auto rounded-lg px-2 py-1 text-xs font-semibold transition-colors ${
            showResolved ? "bg-chalk/15 text-chalk" : "text-chalk-soft hover:bg-chalk/10 hover:text-chalk"
          }`}
          title="Show resolved threads too"
        >
          Resolved {resolved.length}
        </button>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1 text-chalk-soft hover:bg-chalk/10 hover:text-chalk"
          aria-label="Close comments"
        >
          <X className="h-4 w-4" />
        </button>
      </header>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 [scrollbar-width:thin]">
        {draft && (
          <section aria-label="New comment" className="rounded-xl border border-mark-sun/60 p-3">
            <p className="mb-2 truncate text-xs font-semibold text-chalk-soft">On {where(draft)}</p>
            <Composer
              key={draft}
              label="New comment"
              placeholder="Add a comment. Type @ to mention someone"
              autoFocus
              onPost={(body, mentions) => onPost(body, { shapeId: draft }, mentions)}
              onCancel={onCancelDraft}
            />
          </section>
        )}
        {error && (
          <p role="alert" className="flex items-start gap-2 rounded-xl bg-vermilion/15 px-3 py-2 text-sm text-chalk">
            <span className="flex-1">{error}</span>
            <button
              type="button"
              onClick={onDismissError}
              className="rounded p-0.5 text-chalk-soft hover:text-chalk"
              aria-label="Dismiss"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </p>
        )}
        {hint && !draft && <p className="rounded-xl bg-chalk/5 px-3 py-2 text-sm text-chalk/70">{hint}</p>}
        {!loaded ? (
          <div className="flex justify-center py-6 text-chalk-soft">
            <Spinner />
          </div>
        ) : shown.length === 0 && !draft ? (
          <p className="px-1 py-4 text-center text-sm text-chalk-faint">
            {resolved.length && !showResolved
              ? "All resolved."
              : "No comments yet. With the comment tool (C), click a shape."}
          </p>
        ) : (
          shown.map((t) => (
            <ThreadCard
              key={t.root.id}
              thread={t}
              where={where(t.root.shapeId)}
              gone={missing.has(t.root.shapeId)}
              active={active === t.root.shapeId}
              fresh={[t.root, ...t.replies].some((c) => fresh.has(c.id))}
              me={me}
              onFocus={() => onFocus(t.root.shapeId)}
              onReply={(body, mentions) => onPost(body, { parentId: t.root.id }, mentions)}
              onResolve={(r) => onResolve(t.root.id, r)}
              onDelete={onDelete}
            />
          ))
        )}
      </div>
    </aside>
    </People.Provider>
  );
}
