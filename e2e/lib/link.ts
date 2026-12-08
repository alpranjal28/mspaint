import type { Page, WebSocketRoute } from "@playwright/test";

/**
 * Puts the page's live connection behind a switch:
 * - "pass": through to the real server;
 * - "refuse": new connections close at once (the server is unreachable);
 * - "silent": connected, but nothing gets through either way (bad wifi that
 *   never closes the socket).
 */
export async function linkSwitch(page: Page) {
  let mode: "pass" | "refuse" | "silent" = "pass";
  const open = new Map<WebSocketRoute, WebSocketRoute>();
  await page.routeWebSocket(/:8080/, (ws) => {
    if (mode === "refuse") return void ws.close({ code: 1011, reason: "test: refused" });
    const server = ws.connectToServer();
    open.set(ws, server);
    ws.onClose(() => open.delete(ws));
    ws.onMessage((m) => mode === "pass" && server.send(m));
    server.onMessage((m) => mode === "pass" && ws.send(m));
  });
  return {
    set: (m: typeof mode) => (mode = m),
    /** Drops every open connection, as a network failure would (the server's heartbeat ends its side). */
    cut: async () => {
      for (const [ws, server] of [...open]) {
        await server.close();
        await ws.close({ code: 1011, reason: "test: cut" });
      }
    },
  };
}
