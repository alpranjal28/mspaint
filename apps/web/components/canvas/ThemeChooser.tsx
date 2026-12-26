import { type LucideIcon, Monitor, Moon, Sun } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { setThemeChoice, type ThemeChoice, useTheme } from "../../src/lib/theme";
import { PANEL } from "./styles";

const THEMES: { value: ThemeChoice; label: string; icon: LucideIcon }[] = [
  { value: "dark", label: "Dark", icon: Moon },
  { value: "light", label: "Light", icon: Sun },
  { value: "system", label: "System", icon: Monitor },
];

/** The canvas's theme: a button showing the current pick, and its menu. */
export function ThemeChooser({ className = "" }: { className?: string }) {
  const { choice } = useTheme();
  const [at, setAt] = useState<{ right: number; bottom: number } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const picked = THEMES.find((t) => t.value === choice)!;
  const Icon = picked.icon;

  useEffect(() => {
    if (!at) return;
    list.current?.querySelector<HTMLElement>("[aria-checked='true']")?.focus();
    const outside = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!list.current?.contains(t) && !trigger.current?.contains(t)) setAt(null);
    };
    const away = () => setAt(null);
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", away);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", away);
    };
  }, [at]);

  const open = () => {
    const r = trigger.current?.getBoundingClientRect();
    if (r) setAt({ right: Math.max(8, window.innerWidth - r.right), bottom: window.innerHeight - r.top + 8 });
  };
  const close = () => {
    setAt(null);
    trigger.current?.focus();
  };
  const onKey = (e: React.KeyboardEvent) => {
    const items = [...(list.current?.querySelectorAll<HTMLElement>("[role='menuitemradio']") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
    } else if (e.key === "Escape" || e.key === "Tab") {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };

  return (
    <>
      <button
        ref={trigger}
        type="button"
        onClick={() => (at ? setAt(null) : open())}
        aria-label={`Theme: ${picked.label}`}
        title={`Theme: ${picked.label}`}
        aria-haspopup="menu"
        aria-expanded={!!at}
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-chalk/70 transition-colors hover:bg-chalk/10 hover:text-chalk ${className}`}
      >
        <Icon className="h-[18px] w-[18px]" strokeWidth={2.25} />
      </button>
      {at &&
        createPortal(
          <div
            ref={list}
            role="menu"
            aria-label="Theme"
            onKeyDown={onKey}
            style={{ right: at.right, bottom: at.bottom }}
            className={`${PANEL} fixed z-50 w-40 flex-col items-stretch`}
          >
            {THEMES.map((t) => (
              <button
                key={t.value}
                type="button"
                role="menuitemradio"
                aria-checked={t.value === choice}
                onClick={() => {
                  setThemeChoice(t.value);
                  close();
                }}
                className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors focus:outline-none ${
                  t.value === choice
                    ? "bg-sun text-ink"
                    : "text-chalk/80 hover:bg-chalk/10 hover:text-chalk focus:bg-chalk/10"
                }`}
              >
                <t.icon className="h-4 w-4" strokeWidth={2.25} />
                {t.label}
              </button>
            ))}
          </div>,
          document.body
        )}
    </>
  );
}
