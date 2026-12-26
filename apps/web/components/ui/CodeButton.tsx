"use client";
import { Check, Copy } from "lucide-react";
import { useState } from "react";

/** A share code to copy, with what it lets people do. */
export function CodeButton({ label, code }: { label: string; code: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <button
      type="button"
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
