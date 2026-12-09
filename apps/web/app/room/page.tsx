"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Check, Copy, LogOut, Plus, Ticket, Trash2, Users } from "lucide-react";
import { DeleteModal, LeaveModal } from "../../components/ExitRoom";
import { RoomMembers } from "../../components/RoomMembers";
import { Logo } from "../../components/ui/Logo";
import { Modal } from "../../components/ui/Modal";
import { PageLoader, Spinner } from "../../components/ui/PageLoader";
import {
  authedRequest,
  errorMessage,
  getUsername,
  signOut,
  useRequireAuth,
} from "../../src/lib/auth";

export interface Room {
  id: number;
  name: string;
  shareCode: string;
  /** Owner only: the view-only code. */
  viewCode?: string;
  /** Non-owner only: whether they can draw. */
  role?: "editor" | "viewer";
  createdAt: string;
  joinedAt: string;
  isOwner: boolean;
  /** Owner only: requests waiting for approval / approved members. */
  pendingCount?: number;
  memberCount?: number;
  /** Non-owner only: "pending" until the owner approves. */
  status?: "approved" | "pending";
}

/** A share code to copy, with what it lets people do. */
function CodeButton({ label, code }: { label: string; code: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <button
      onClick={copy}
      className="flex w-full items-center justify-between gap-3 rounded-xl border-2 border-dashed border-ink/30 px-3 py-2 text-left transition-colors hover:border-ink hover:bg-paper"
      // No aria-label: the name is what it shows ("Can edit ABC123 Copy"),
      // so voice control users can say what they see.
      title={`Copy the ${label.toLowerCase()} code`}
    >
      <span className="min-w-0">
        <span className="block text-[11px] font-semibold uppercase tracking-wider text-ink-faint">{label}</span>
        <span className="font-mono text-sm tracking-[0.2em]">{code}</span>
      </span>
      <span className="flex shrink-0 items-center gap-1 text-xs font-semibold text-ink-soft">
        {copied ? (
          <>
            <Check className="h-3.5 w-3.5 text-mint" /> Copied
          </>
        ) : (
          <>
            <Copy className="h-3.5 w-3.5" /> Copy
          </>
        )}
      </span>
    </button>
  );
}

export interface RoomResponse {
  rooms: Room[];
  message?: string;
}

export interface CreateRoomResponse {
  room: Room;
  message: string;
}

const BANDS = ["bg-vermilion", "bg-sun", "bg-mint", "bg-cobalt"];

export default function RoomsPage() {
  const gate = useRequireAuth();
  const [rooms, setRooms] = useState<Room[] | null>(null);
  const [username, setUsername] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [isCreating, setIsCreating] = useState(false);
  const [newRoomName, setNewRoomName] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [isJoinOpen, setIsJoinOpen] = useState(false);
  const [joinCode, setJoinCode] = useState("");
  const [joinError, setJoinError] = useState<string | null>(null);

  const [roomToLeave, setRoomToLeave] = useState<Room | null>(null);
  const [roomToDelete, setRoomToDelete] = useState<Room | null>(null);
  const [membersRoom, setMembersRoom] = useState<Room | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const fetchRooms = useCallback(async () => {
    try {
      const data = await authedRequest<RoomResponse>({ method: "GET", url: "/rooms" });
      setRooms(data.rooms);
      setError(null);
    } catch (err) {
      setRooms((r) => r ?? []);
      setError(errorMessage(err, "Failed to load rooms"));
    }
  }, []);

  useEffect(() => {
    if (gate !== "allowed") return;
    setUsername(getUsername());
    fetchRooms();
    // Keep request badges and pending/approved states fresh.
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") fetchRooms();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [gate, fetchRooms]);

  const createRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setCreateError(null);
    try {
      await authedRequest<CreateRoomResponse>({
        method: "POST",
        url: "/room",
        data: { name: newRoomName.trim() },
      });
      setNewRoomName("");
      setIsCreating(false);
      await fetchRooms();
    } catch (err) {
      setCreateError(errorMessage(err, "Failed to create room"));
    } finally {
      setBusy(false);
    }
  };

  const joinRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setJoinError(null);
    try {
      await authedRequest({
        method: "POST",
        url: "/room/join",
        data: { code: joinCode.trim().toUpperCase() },
      });
      closeJoin();
      setNotice("Request sent. You'll be able to open the room once its owner approves you.");
      await fetchRooms();
    } catch (err) {
      setJoinError(errorMessage(err, "Failed to join room"));
    } finally {
      setBusy(false);
    }
  };

  const closeJoin = () => {
    setIsJoinOpen(false);
    setJoinCode("");
    setJoinError(null);
  };

  const confirmLeave = async () => {
    if (!roomToLeave) return;
    try {
      await authedRequest({ method: "POST", url: `/room/${roomToLeave.id}/leave` });
      setRooms((rs) => rs?.filter((r) => r.id !== roomToLeave.id) ?? null);
    } catch (err) {
      setError(errorMessage(err, "Failed to leave room"));
    }
    setRoomToLeave(null);
  };

  const confirmDelete = async () => {
    if (!roomToDelete) return;
    try {
      await authedRequest({ method: "DELETE", url: `/room/${roomToDelete.id}/delete` });
      setRooms((rs) => rs?.filter((r) => r.id !== roomToDelete.id) ?? null);
    } catch (err) {
      setError(errorMessage(err, "Failed to delete room"));
    }
    setRoomToDelete(null);
  };

  if (gate === "checking") return <PageLoader />;

  return (
    <div className="bg-dots min-h-screen">
      <header className="border-b-2 border-ink/10 bg-paper/80 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-6">
          <Logo href="/room" />
          <div className="flex items-center gap-3">
            {username && (
              <span className="hidden items-center gap-2 text-sm font-medium text-ink-soft sm:flex">
                <span className="grid h-8 w-8 place-items-center rounded-full border-2 border-ink bg-cobalt text-xs font-bold uppercase text-white">
                  {username.slice(0, 1)}
                </span>
                {username}
              </span>
            )}
            <button onClick={signOut} className="btn-ghost" title="Sign out">
              <LogOut className="h-4 w-4" />
              <span className="hidden sm:inline">Sign out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-12">
        <div className="flex flex-col justify-between gap-6 md:flex-row md:items-end">
          <div>
            <p className="eyebrow mb-2">Your studio</p>
            <h1 className="font-display text-6xl tracking-tight">Rooms</h1>
          </div>
          <div className="flex flex-wrap gap-3">
            <button onClick={() => setIsJoinOpen(true)} className="btn-secondary">
              <Ticket className="h-4 w-4" /> Join with code
            </button>
            <button
              onClick={() => {
                setIsCreating(true);
                setCreateError(null);
              }}
              className="btn-primary"
            >
              <Plus className="h-4 w-4" /> New room
            </button>
          </div>
        </div>

        {notice && (
          <div
            role="status"
            className="mt-8 flex items-start justify-between gap-4 rounded-xl border-2 border-ink bg-mint-light px-4 py-3 text-sm font-medium"
          >
            {notice}
            <button onClick={() => setNotice(null)} className="text-ink-soft hover:text-ink" aria-label="Dismiss">
              ✕
            </button>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mt-8 rounded-xl border-2 border-vermilion bg-vermilion-light px-4 py-3 text-sm font-medium text-vermilion-dark"
          >
            {error}
          </div>
        )}

        {isCreating && (
          <form onSubmit={createRoom} className="card mt-8 animate-rise p-5">
            <label htmlFor="room-name" className="field-label">
              Name your room
            </label>
            <div className="flex flex-col gap-3 sm:flex-row">
              <input
                id="room-name"
                value={newRoomName}
                onChange={(e) => setNewRoomName(e.target.value)}
                placeholder="sprint-planning"
                autoFocus
                required
                minLength={3}
                maxLength={20}
                className="field flex-1"
              />
              <div className="flex gap-2">
                <button type="submit" disabled={busy} className="btn-primary">
                  {busy ? <Spinner className="h-4 w-4" /> : "Create"}
                </button>
                <button type="button" onClick={() => setIsCreating(false)} className="btn-ghost">
                  Cancel
                </button>
              </div>
            </div>
            <p className="mt-2 text-xs text-ink-faint">3–20 characters. Must be unique.</p>
            {createError && (
              <p className="mt-2 text-sm font-medium text-vermilion-dark">{createError}</p>
            )}
          </form>
        )}

        {rooms === null ? (
          <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-48 animate-pulse rounded-2xl border-2 border-ink/10 bg-paper-deep" />
            ))}
          </div>
        ) : rooms.length === 0 ? (
          !isCreating && (
            <div className="mt-10 rounded-2xl border-2 border-dashed border-ink/30 px-6 py-20 text-center">
              <p className="font-display text-4xl">A clean slate.</p>
              <p className="mx-auto mt-2 max-w-sm text-ink-soft">
                Start a room of your own, or join a friend’s with their share code.
              </p>
              <button onClick={() => setIsCreating(true)} className="btn-primary mt-6">
                <Plus className="h-4 w-4" /> Create your first room
              </button>
            </div>
          )
        ) : (
          <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {rooms.map((room) => (
              <RoomCard
                key={room.id}
                room={room}
                onDelete={() => setRoomToDelete(room)}
                onLeave={() => setRoomToLeave(room)}
                onMembers={() => setMembersRoom(room)}
              />
            ))}
          </div>
        )}
      </main>

      <Modal open={isJoinOpen} onClose={closeJoin} title="Join a room">
        <p className="mb-5 text-ink-soft">
          Paste the 8-character code the room owner shared with you. They’ll get a
          request to approve.
        </p>
        <form onSubmit={joinRoom} className="space-y-4">
          <input
            value={joinCode}
            autoFocus
            onChange={(e) => setJoinCode(e.target.value)}
            placeholder="K7QX2M9P"
            required
            className="field text-center font-mono text-xl uppercase tracking-[0.3em]"
          />
          {joinError && <p className="text-sm font-medium text-vermilion-dark">{joinError}</p>}
          <div className="flex justify-end gap-3">
            <button type="button" onClick={closeJoin} className="btn-ghost">
              Cancel
            </button>
            <button type="submit" disabled={busy} className="btn-primary">
              {busy ? <Spinner className="h-4 w-4" /> : "Join"}
            </button>
          </div>
        </form>
      </Modal>

      {membersRoom && (
        <RoomMembers
          room={membersRoom}
          onClose={() => setMembersRoom(null)}
          onChanged={fetchRooms}
        />
      )}

      <DeleteModal
        isOpen={!!roomToDelete}
        onClose={() => setRoomToDelete(null)}
        onConfirm={confirmDelete}
        roomName={roomToDelete?.name || ""}
      />
      <LeaveModal
        isOpen={!!roomToLeave}
        onClose={() => setRoomToLeave(null)}
        onConfirm={confirmLeave}
        roomName={roomToLeave?.name || ""}
      />
    </div>
  );
}

function RoomCard({
  room,
  onDelete,
  onLeave,
  onMembers,
}: {
  room: Room;
  onDelete: () => void;
  onLeave: () => void;
  onMembers: () => void;
}) {
  const isPending = !room.isOwner && room.status === "pending";
  const isViewer = !room.isOwner && room.role === "viewer";
  const band = BANDS[room.id % BANDS.length];
  const date = new Date(room.isOwner ? room.createdAt : room.joinedAt).toLocaleDateString(
    undefined,
    { month: "short", day: "numeric", year: "numeric" }
  );

  return (
    <article className="card group flex flex-col overflow-hidden transition-transform hover:-translate-y-1 hover:shadow-hard-lg">
      <div className={`h-3 border-b-2 border-ink ${band}`} />
      <div className="flex flex-1 flex-col p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="truncate text-xl font-semibold">{room.name}</h3>
            <p className="mt-0.5 text-sm text-ink-faint">
              {room.isOwner ? "Created" : isPending ? "Requested" : "Joined"} {date}
              {room.isOwner && !!room.memberCount && (
                <> · {room.memberCount} member{room.memberCount === 1 ? "" : "s"}</>
              )}
            </p>
          </div>
          <span
            className={`shrink-0 rounded-full border-2 border-ink px-2.5 py-0.5 text-xs font-semibold ${
              room.isOwner ? "bg-sun-light" : isPending ? "bg-paper-deep" : "bg-cobalt-light"
            }`}
          >
            {room.isOwner ? "Owner" : isPending ? "Pending" : isViewer ? "Viewer" : "Member"}
          </span>
        </div>

        {room.isOwner && !!room.pendingCount && (
          <button
            onClick={onMembers}
            className="mt-4 flex items-center justify-between rounded-xl border-2 border-ink bg-sun px-3 py-2 text-left text-sm font-semibold shadow-hard-sm transition-transform hover:-translate-y-px"
          >
            {room.pendingCount} request{room.pendingCount === 1 ? "" : "s"} to join
            <span aria-hidden>Review →</span>
          </button>
        )}

        {isPending && (
          <p className="mt-4 rounded-xl bg-paper-deep px-3 py-2 text-sm text-ink-soft">
            Waiting for the owner to approve your request.
          </p>
        )}

        {room.isOwner && room.shareCode && (
          <div className="mt-4 space-y-2">
            <CodeButton label="Can edit" code={room.shareCode} />
            {room.viewCode && <CodeButton label="View only" code={room.viewCode} />}
          </div>
        )}

        <div className="mt-auto flex items-center justify-between pt-5">
          <Link href={`/room/${room.id}`} className="btn-secondary py-2">
            {isPending ? "Waiting room →" : "Open canvas →"}
          </Link>
          <div className="flex items-center gap-1">
            {room.isOwner && (
              <button
                onClick={onMembers}
                className="rounded-lg p-2 text-ink-faint transition-colors hover:bg-cobalt-light hover:text-ink"
                title="Members & requests"
                aria-label="Members and requests"
              >
                <Users className="h-4 w-4" />
              </button>
            )}
            <button
              onClick={room.isOwner ? onDelete : onLeave}
              className="rounded-lg p-2 text-ink-faint transition-colors hover:bg-vermilion-light hover:text-vermilion-dark"
              title={room.isOwner ? "Delete room" : isPending ? "Cancel request" : "Leave room"}
              aria-label={room.isOwner ? "Delete room" : isPending ? "Cancel request" : "Leave room"}
            >
              {room.isOwner ? <Trash2 className="h-4 w-4" /> : <LogOut className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}
