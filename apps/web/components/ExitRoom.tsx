import { Modal } from "./ui/Modal";

interface ConfirmProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  roomName: string;
}

export function DeleteModal({ isOpen, onClose, onConfirm, roomName }: ConfirmProps) {
  return (
    <Modal open={isOpen} onClose={onClose} title="Delete this room?">
      <p className="mb-6 text-ink-soft">
        <strong className="text-ink">“{roomName}”</strong> and every drawing in it
        will be gone for everyone. This can’t be undone.
      </p>
      <div className="flex justify-end gap-3">
        <button onClick={onClose} className="btn-ghost">
          Keep it
        </button>
        <button onClick={onConfirm} className="btn-danger">
          Delete room
        </button>
      </div>
    </Modal>
  );
}

export function LeaveModal({ isOpen, onClose, onConfirm, roomName }: ConfirmProps) {
  return (
    <Modal open={isOpen} onClose={onClose} title="Leave this room?">
      <p className="mb-6 text-ink-soft">
        You’ll lose access to <strong className="text-ink">“{roomName}”</strong>{" "}
        until someone shares the code with you again.
      </p>
      <div className="flex justify-end gap-3">
        <button onClick={onClose} className="btn-ghost">
          Stay
        </button>
        <button onClick={onConfirm} className="btn-danger">
          Leave room
        </button>
      </div>
    </Modal>
  );
}
