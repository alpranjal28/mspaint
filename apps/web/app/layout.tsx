import "./globals.css";
import type { Metadata } from "next";
import { headers } from "next/headers";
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
  // On an iPhone's home screen, which doesn't read all of the manifest.
  appleWebApp: { capable: true, title: "draw.app", statusBarStyle: "default" },
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Reading it also renders pages per request, as the nonce must be new each time.
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    // The script sets data-board before React loads, so the server's markup differs.
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Browsers hide the nonce from scripts, so React sees a difference. */}
        <script nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body
        className={`${display.variable} ${sans.variable} ${mono.variable} ${hand.variable} font-sans`}
      >
        {children}
      </body>
    </html>
  );
}
