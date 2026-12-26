// tailwind config is required for editor support

import type { Config } from "tailwindcss";
import sharedConfig from "@repo/tailwind-config";

const config: Pick<Config, "content" | "presets" | "theme"> = {
  content: [
    "./app/**/*.tsx",
    "./components/**/*.tsx",
    "./src/**/*.{ts,tsx}",
  ],
  presets: [sharedConfig],
  theme: {
    extend: {
      // `tall` is a raw query, so Tailwind drops `min-[…px]:` classes (it only
      // warns): name a width here instead. `wide` fits the action bar's labels,
      // `wider` the tool bar's.
      screens: { wide: "1440px", wider: "1680px", tall: { raw: "(min-height: 700px)" } },
      colors: {
        // Sketchbook palette: warm paper, soft-black ink, and a few paint pots.
        paper: { DEFAULT: "#F5F0E6", deep: "#ECE4D4", card: "#FFFDF8" },
        ink: { DEFAULT: "#1B1A1F", soft: "#4A4752", faint: "#6E6976" },
        // Fixed, for pictures of the canvas on the paper pages.
        slate: { canvas: "#17161B" },
        // The canvas and what floats on it: these follow its theme (the
        // variables in globals.css). `chalk` is whatever reads on a panel.
        board: "rgb(var(--board) / <alpha-value>)",
        panel: "rgb(var(--panel) / <alpha-value>)",
        chalk: {
          DEFAULT: "rgb(var(--chalk) / <alpha-value>)",
          soft: "var(--chalk-soft)",
          faint: "var(--chalk-faint)",
        },
        // The paint pots as text, icons and rings on a panel.
        mark: {
          sun: "rgb(var(--mark-sun) / <alpha-value>)",
          mint: "rgb(var(--mark-mint) / <alpha-value>)",
          vermilion: "rgb(var(--mark-vermilion) / <alpha-value>)",
        },
        shade: "var(--shade)",
        // White text needs `dark` or `deep` (4.5:1); `DEFAULT` is for fills and large type.
        vermilion: { DEFAULT: "#F0532D", dark: "#B8341A", deep: "#9A2B15", light: "#FDE3DA" },
        cobalt: { DEFAULT: "#2F5BFF", light: "#DCE4FF" },
        sun: { DEFAULT: "#FFC53D", light: "#FFF1CC" },
        mint: { DEFAULT: "#1FB58F", light: "#D5F4EB" },
      },
      fontFamily: {
        display: ["var(--font-display)", "Georgia", "serif"],
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "monospace"],
        hand: ["var(--font-hand)", "cursive"],
      },
      boxShadow: {
        hard: "4px 4px 0 0 #1B1A1F",
        "hard-sm": "2px 2px 0 0 #1B1A1F",
        "hard-lg": "8px 8px 0 0 #1B1A1F",
      },
      keyframes: {
        draw: { to: { strokeDashoffset: "0" } },
        rise: {
          from: { opacity: "0", transform: "translateY(12px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
      },
      animation: {
        draw: "draw 1.6s ease-out forwards",
        rise: "rise 0.5s ease-out both",
      },
    },
  },
};

export default config;
