import "./globals.css";
import type { Metadata } from "next";
import { THEME_SCRIPT } from "../src/lib/themeScript";
import { Caveat, Instrument_Serif, Inter, JetBrains_Mono } from "next/font/google";

const display = Instrument_Serif({
  subsets: ["latin"],
  weight: "400",
  style: ["normal", "italic"],
  variable: "--font-display",
});
const sans = Inter({ subsets: ["latin"], variable: "--font-sans" });
// Sticky notes' handwriting (drawn on the canvas; see Game.ts).
const hand = Caveat({ subsets: ["latin"], weight: "600", variable: "--font-hand" });
const mono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-mono",
});

export const metadata: Metadata = {
  title: "draw.app · Draw together, in real time",
  description:
    "A shared, infinite sketchbook. Open a room, send the code, and draw with your team in real time.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    // The script sets data-board before React loads, so the server's markup differs.
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body
        className={`${display.variable} ${sans.variable} ${mono.variable} ${hand.variable} font-sans`}
      >
        {children}
      </body>
    </html>
  );
}
