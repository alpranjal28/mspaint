import { MonitorDown } from "lucide-react";
import { useRef, useState } from "react";
import { askToInstall, hideInstall, useInstall } from "../../src/lib/install";
import { BoardDialog } from "./LocalBoard";

/**
 * Installs the site as an app: the browser's own question, or where there is
 * none (Safari), how to do it by hand. Nothing where it can't be installed.
 * `pill`: the one over the board, which goes once they've said no.
 */
export function InstallApp({ pill = false }: { pill?: boolean }) {
  const { way, hidden } = useInstall();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  if (!way || (pill && hidden && !open)) return null;
  const close = () => {
    setOpen(false);
    hideInstall();
    trigger.current?.focus();
  };
  return (
    <>
      <button
        ref={trigger}
        type="button"
        onClick={() => (way === "prompt" ? void askToInstall() : setOpen(true))}
        title="Install draw.app: its own window, and it opens offline"
        className={
          pill
            ? "flex h-9 items-center gap-1.5 rounded-full border border-chalk/10 bg-panel/95 px-3.5 text-sm font-medium text-chalk/80 shadow-lg shadow-shade backdrop-blur transition-colors hover:text-chalk"
            : "btn-secondary"
        }
      >
        <MonitorDown className="h-4 w-4" />
        {pill ? "Install" : "Install app"}
      </button>
      {open && (
        <BoardDialog title="Install draw.app" onClose={close}>
          <ol className="list-decimal space-y-1.5 pl-5 text-ink-soft">
            {way === "ios" ? (
              <>
                <li>Open your browser’s Share menu.</li>
                <li>Choose “Add to Home Screen”, then “Add”.</li>
              </>
            ) : (
              <>
                <li>In Safari’s menu bar, open “File”.</li>
                <li>Choose “Add to Dock”, then “Add”.</li>
              </>
            )}
          </ol>
          <p className="mt-3 text-sm text-ink-soft">
            The app keeps its own board, apart from this one. To bring this one along, download a copy here first and
            open the file in the app.
          </p>
          <button type="button" autoFocus onClick={close} className="btn-primary mt-6">
            Got it
          </button>
        </BoardDialog>
      )}
    </>
  );
}
