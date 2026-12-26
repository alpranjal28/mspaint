"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LinkState, BoardConnection } from "../draw/connection";
import { fetchComments, type Person, type RoomComment } from "../draw/http";
import { getUsername } from "../src/lib/auth";

/** A comment write the room hasn't confirmed yet. */
type Pending = {
  seq: number;
  /** The comment it adds, or acts on. */
  id: string;
  op: "add" | "resolve" | "delete";
  message: Record<string, unknown>;
  at: string;
  /** When it last went out (ms epoch); unset = not sent on this link. */
  sentAt?: number;
};

/** No echo this long after sending: send it again. */
const RESEND_MS = 8_000;
/** How long a post waits (with the box busy) before counting as queued. */
const WAIT_MS = 8_000;

/**
 * A room's comments, kept live: loaded on open and after each reconnect,
 * updated by the room's messages (handed in through `onEvent`).
 *
 * Writes (add, resolve, reopen, delete) go through an outbox, like shapes:
 * they show at once, wait out a dropped link, and are sent again until the
 * room confirms them. The server takes re-sends safely (adds by id, resolve
 * as a state, a delete of something gone counts as done). Only a refusal
 * (comment-error) undoes one, and says why.
 */
export function useComments(
  roomId: number,
  conn: BoardConnection,
  link: LinkState,
  /** Whether the shape is still in the board's own outbox (drawn offline, say). */
  shapeUnsaved: (shapeId: string) => boolean = () => false
) {
  const shapeUnsavedRef = useRef(shapeUnsaved);
  shapeUnsavedRef.current = shapeUnsaved;
  const [known, setKnown] = useState<RoomComment[]>([]);
  const knownRef = useRef(known);
  knownRef.current = known;
  const [loaded, setLoaded] = useState(false);
  const [me, setMe] = useState<{ id: string; owner: boolean } | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  // Comments that mention me, not yet seen: the badge on the Comment tool.
  const [unread, setUnread] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [outbox, setOutbox] = useState<Pending[]>([]);
  const outboxRef = useRef(outbox);
  outboxRef.current = outbox;
  const meRef = useRef(me);
  meRef.current = me;
  const seq = useRef(0);
  // A post waiting (briefly) to hear it landed, by outbox seq.
  const waits = useRef(new Map<number, { done: () => void; fail: (m: string) => void; timer: number }>());
  // Live changes seen while a load is in flight: the load mustn't undo them.
  const liveSince = useRef<Map<string, RoomComment | null> | null>(null);

  const settle = (seqNo: number, error?: string) => {
    const w = waits.current.get(seqNo);
    if (!w) return false;
    waits.current.delete(seqNo);
    clearTimeout(w.timer);
    if (error) w.fail(error);
    else w.done();
    return true;
  };

  /**
   * Sends what's due: not yet sent on this link, or unanswered for a while.
   * Whatever builds on an add still waiting (a reply to a new thread, a
   * resolve of it) waits for that add to land: the server handles messages
   * side by side, so sent together the reply could arrive first. Likewise a
   * new thread waits for its shape, if that's still on its way.
   */
  const flush = useCallback(() => {
    const now = Date.now();
    let changed = false;
    const adding = new Set<string>();
    const next = outboxRef.current.map((p) => {
      const after = p.op === "add" ? (p.message.parentId as string | undefined) : p.id;
      const shapeId = p.message.shapeId as string | undefined;
      const blocked = (!!after && adding.has(after)) || (!!shapeId && shapeUnsavedRef.current(shapeId));
      if (p.op === "add") adding.add(p.id);
      if (blocked) return p;
      if (p.sentAt && now - p.sentAt < RESEND_MS) return p;
      if (!conn.send({ type: "comment", roomId, id: p.id, ...p.message })) return p;
      changed = true;
      return { ...p, sentAt: now };
    });
    if (changed) setOutbox((outboxRef.current = next));
  }, [conn, roomId]);

  const enqueue = (id: string, op: Pending["op"], message: Record<string, unknown>) =>
    new Promise<void>((done, fail) => {
      const p: Pending = { seq: ++seq.current, id, op, message: { op, ...message }, at: new Date().toISOString() };
      setOutbox((outboxRef.current = [...outboxRef.current, p]));
      if (link !== "open") return done(); // it shows now and goes when we're back
      // Online: hold the box until it lands (or a refusal), so a refusal can
      // keep the text. Slow: count it as queued and let go.
      const timer = window.setTimeout(() => {
        waits.current.delete(p.seq);
        done();
      }, WAIT_MS);
      waits.current.set(p.seq, { done, fail: (m) => fail(new Error(m)), timer });
      flush();
    });

  // A new link: everything unconfirmed goes again. Then keep retrying.
  const linkOpen = link === "open";
  useEffect(() => {
    if (!linkOpen) {
      setOutbox((outboxRef.current = outboxRef.current.map(({ sentAt: _, ...p }) => p)));
      return;
    }
    flush();
    const t = window.setInterval(flush, 3_000);
    return () => clearInterval(t);
  }, [linkOpen, flush]);

  // Load on open, and again after each reconnect (changes made meanwhile).
  useEffect(() => {
    if (!linkOpen) return;
    let cancelled = false;
    liveSince.current = new Map();
    fetchComments(roomId).then(
      (data) => {
        if (cancelled) return;
        // What arrived live during the load is newer than the load.
        const live = liveSince.current ?? new Map();
        liveSince.current = null;
        const list = data.comments.filter((c) => !live.has(c.id) && !live.has(c.parentId ?? ""));
        for (const [, c] of live) if (c) list.push(c);
        list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        setKnown(list);
        setMe(data.me);
        setPeople(data.people ?? []);
        setUnread(new Set(data.unread ?? []));
        setLoaded(true);
      },
      () => {
        liveSince.current = null;
        if (!cancelled) setLoaded(true);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [roomId, linkOpen]);

  /** The room's comment messages; true when it was one. */
  const onEvent = (event: Record<string, unknown>): boolean => {
    if (event.type === "comment") {
      const c = event.comment as RoomComment;
      liveSince.current?.set(c.id, c);
      const myId = meRef.current?.id;
      setKnown((list) => {
        const i = list.findIndex((x) => x.id === c.id);
        if (i < 0) {
          // Someone mentioned me just now.
          if (myId && c.author.id !== myId && c.mentions?.some((m) => m.id === myId)) {
            setUnread((u) => new Set(u).add(c.id));
          }
          return [...list, c];
        }
        const next = list.slice();
        next[i] = c;
        return next;
      });
      // The oldest add or resolve waiting on it has landed.
      const p = outboxRef.current.find((x) => x.id === c.id && x.op !== "delete");
      if (p) {
        setOutbox((outboxRef.current = outboxRef.current.filter((x) => x !== p)));
        settle(p.seq);
        // Whatever waited on it can go now.
        if (p.op === "add") flush();
      }
      return true;
    }
    if (event.type === "comment-deleted") {
      const id = event.id as string;
      liveSince.current?.set(id, null);
      const gone = new Set(knownRef.current.filter((c) => c.id === id || c.parentId === id).map((c) => c.id));
      gone.add(id);
      setKnown((list) => list.filter((c) => !gone.has(c.id) && c.parentId !== id));
      setUnread((u) => (u.size ? new Set([...u].filter((x) => !gone.has(x))) : u));
      // Nothing waiting on it matters now.
      outboxRef.current.filter((x) => gone.has(x.id)).forEach((x) => settle(x.seq));
      setOutbox((outboxRef.current = outboxRef.current.filter((x) => !gone.has(x.id))));
      return true;
    }
    if (event.type === "comment-error") {
      const id = event.id as string;
      const message = (event.message as string) || "That didn't work";
      const p = outboxRef.current.find((x) => x.id === id);
      if (!p) return true;
      setOutbox((outboxRef.current = outboxRef.current.filter((x) => x !== p)));
      if (p.op === "delete" && /gone/i.test(message)) {
        // Deleted already (a re-send after the first went through).
        setKnown((list) => list.filter((c) => c.id !== id && c.parentId !== id));
        settle(p.seq);
      } else if (!settle(p.seq, message)) {
        // Nobody's waiting (it was queued offline): say so in the panel.
        setError(`A comment couldn't be saved: ${message}`);
      }
      return true;
    }
    return false;
  };

  const myName = people.find((p) => p.id === me?.id)?.username ?? getUsername() ?? "You";
  /** The server's comments with what's still in the outbox laid over them. */
  const comments = useMemo(() => {
    let list = known;
    for (const p of outbox) {
      if (p.op === "add" && !list.some((c) => c.id === p.id)) {
        const parentId = (p.message.parentId as string | undefined) ?? null;
        const shapeId = (p.message.shapeId as string | undefined) ?? list.find((c) => c.id === parentId)?.shapeId;
        if (!shapeId) continue;
        const mentioned = new Set((p.message.mentions as string[] | undefined) ?? []);
        list = [
          ...list,
          {
            id: p.id,
            shapeId,
            parentId,
            body: p.message.body as string,
            author: { id: me?.id ?? "", username: myName },
            createdAt: p.at,
            resolved: false,
            resolvedBy: null,
            resolvedAt: null,
            mentions: people.filter((x) => mentioned.has(x.id)),
          },
        ];
      } else if (p.op === "resolve") {
        const resolved = p.message.resolved !== false;
        list = list.map((c) =>
          c.id === p.id
            ? { ...c, resolved, resolvedBy: resolved ? myName : null, resolvedAt: resolved ? p.at : null }
            : c
        );
      } else if (p.op === "delete") {
        list = list.filter((c) => c.id !== p.id && c.parentId !== p.id);
      }
    }
    return list;
  }, [known, outbox, me, people, myName]);

  /** Comments of mine the room hasn't confirmed yet. */
  const pending = useMemo(
    () => new Set(outbox.filter((p) => p.op === "add" && !known.some((c) => c.id === p.id)).map((p) => p.id)),
    [outbox, known]
  );

  return {
    comments,
    loaded,
    me,
    people,
    unread,
    setUnread,
    pending,
    /** Writes not yet confirmed (for the "leave anyway?" guard). */
    unsaved: outbox.length,
    error,
    clearError: () => setError(null),
    onEvent,
    post: (body: string, to: { shapeId: string } | { parentId: string }, mentions: string[] = []) =>
      enqueue(crypto.randomUUID(), "add", { body, ...to, ...(mentions.length && { mentions }) }),
    resolve: (id: string, resolved: boolean) => enqueue(id, "resolve", { resolved }),
    remove: (id: string) => enqueue(id, "delete", {}),
  };
}
