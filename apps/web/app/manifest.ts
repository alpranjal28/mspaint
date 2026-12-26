import type { MetadataRoute } from "next";

/** Makes the site installable. It opens on the local board: that needs no account, and works offline. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/draw",
    name: "draw.app",
    short_name: "draw.app",
    description: "A sketchbook that works offline, and with your team in real time.",
    start_url: "/draw",
    scope: "/",
    display: "standalone",
    // The canvas's own colour (`board`, dark): the window's bar, and the screen while it starts.
    background_color: "#17161B",
    theme_color: "#17161B",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
