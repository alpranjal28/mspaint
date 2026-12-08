"use client";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Check, MessageCircle, RotateCcw, Trash2, X } from "lucide-react";
import type { RoomComment } from "../draw/http";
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
  onPost: (body: string) => Promise<void>;
  onCancel?: () => void;
}) {
  const [body, setBody] = useState("");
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
      await onPost(body.trim());
      setBody("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't post that");
    } finally {
      setBusy(false);
    }
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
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
    <div className="space-y-2">
      <textarea
        aria-label={label}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        ref={box}
        onKeyDown={onKey}
        rows={body.includes("\n") ? 3 : 2}
        maxLength={2000}
        placeholder={placeholder}
        className="block w-full resize-none rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-sm text-white placeholder:text-white/40 focus:border-sun focus:outline-none"
      />
      {error && (
        <p role="alert" className="text-xs text-vermilion">
          {error}
        </p>
      )}
      {(body.trim() || onCancel) && (
        <div className="flex justify-end gap-2">
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="rounded-lg px-2.5 py-1 text-xs font-semibold text-white/70 hover:bg-white/10 hover:text-white"
            >
              Cancel
            </button>
          )}
          <button
            type="button"
            onClick={post}
            disabled={!body.trim() || busy}
            className="flex items-center gap-1.5 rounded-lg bg-sun px-3 py-1 text-xs font-semibold text-ink transition-colors hover:bg-white disabled:opacity-40"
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
  return (
    <li className="group">
      <p className="flex items-baseline gap-2 text-xs">
        <span className="font-semibold text-white">{c.author.username}</span>
        <span className="text-white/45">{ago(c.createdAt)}</span>
        {canDelete && !confirm && (
          <button
            type="button"
            onClick={() => setConfirm(true)}
            className="ml-auto rounded p-0.5 text-white/40 opacity-0 transition-opacity hover:text-vermilion focus:opacity-100 group-hover:opacity-100"
            aria-label={`Delete ${c.author.username}'s comment`}
            title={c.parentId ? "Delete" : "Delete the thread"}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
      </p>
      <p className="mt-0.5 whitespace-pre-wrap break-words text-sm text-white/85">{c.body}</p>
      {confirm && (
        <p className="mt-1 flex items-center gap-2 text-xs">
          <span className="text-white/60">{c.parentId ? "Delete this reply?" : "Delete the thread and its replies?"}</span>
          <button
            type="button"
            onClick={() => onDelete().catch((e) => setError(e instanceof Error ? e.message : "Couldn't delete it"))}
            className="rounded-md bg-vermilion px-2 py-0.5 font-semibold text-white"
          >
            Delete
          </button>
          <button type="button" onClick={() => setConfirm(false)} className="rounded-md px-2 py-0.5 text-white/70 hover:bg-white/10">
            Keep
          </button>
        </p>
      )}
      {error && <p className="text-xs text-vermilion">{error}</p>}
    </li>
  );
}

function ThreadCard({
  thread,
  where,
  gone,
  active,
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
  me: { id: string; owner: boolean } | null;
  onFocus: () => void;
  onReply: (body: string) => Promise<void>;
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
        active ? "border-sun bg-white/[0.06]" : "border-white/10"
      } ${root.resolved ? "opacity-60" : ""}`}
    >
      <div className="mb-2 flex items-center gap-2">
        <button
          type="button"
          onClick={onFocus}
          disabled={gone}
          className="min-w-0 flex-1 truncate text-left text-xs font-semibold text-white/60 hover:text-white disabled:hover:text-white/60"
          title={gone ? "The shape was deleted. Undo brings it back." : "Show it on the canvas"}
        >
          {gone ? "Deleted shape" : where}
        </button>
        <button
          type="button"
          onClick={resolve}
          disabled={busy}
          className={`flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold transition-colors ${
            root.resolved ? "text-white/70 hover:bg-white/10" : "text-mint hover:bg-mint/15"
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
        <p className="mt-2 text-xs text-white/50">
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
  onPost: (body: string, to: { shapeId: string } | { parentId: string }) => Promise<void>;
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
    <aside
      role="region"
      aria-label="Comments"
      className={`flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-slate-panel/95 text-white shadow-2xl shadow-black/40 backdrop-blur ${className}`}
    >
      <header className="flex items-center gap-2 border-b border-white/10 px-3 py-2.5">
        <MessageCircle className="h-4 w-4 text-sun" />
        <h2 className="text-sm font-semibold">
          Comments <span className="font-normal text-white/50">{open.length}</span>
        </h2>
        <button
          type="button"
          onClick={onToggleResolved}
          aria-pressed={showResolved}
          className={`ml-auto rounded-lg px-2 py-1 text-xs font-semibold transition-colors ${
            showResolved ? "bg-white/15 text-white" : "text-white/60 hover:bg-white/10 hover:text-white"
          }`}
          title="Show resolved threads too"
        >
          Resolved {resolved.length}
        </button>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1 text-white/60 hover:bg-white/10 hover:text-white"
          aria-label="Close comments"
        >
          <X className="h-4 w-4" />
        </button>
      </header>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 [scrollbar-width:thin]">
        {draft && (
          <section aria-label="New comment" className="rounded-xl border border-sun/60 p-3">
            <p className="mb-2 truncate text-xs font-semibold text-white/60">On {where(draft)}</p>
            <Composer
              key={draft}
              label="New comment"
              placeholder="Add a comment"
              autoFocus
              onPost={(body) => onPost(body, { shapeId: draft })}
              onCancel={onCancelDraft}
            />
          </section>
        )}
        {hint && !draft && <p className="rounded-xl bg-white/5 px-3 py-2 text-sm text-white/70">{hint}</p>}
        {!loaded ? (
          <div className="flex justify-center py-6 text-white/60">
            <Spinner />
          </div>
        ) : shown.length === 0 && !draft ? (
          <p className="px-1 py-4 text-center text-sm text-white/50">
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
              me={me}
              onFocus={() => onFocus(t.root.shapeId)}
              onReply={(body) => onPost(body, { parentId: t.root.id })}
              onResolve={(r) => onResolve(t.root.id, r)}
              onDelete={onDelete}
            />
          ))
        )}
      </div>
    </aside>
  );
}
