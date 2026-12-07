import { API_URL, WEB_URL } from "./lib/env";
import { sql } from "./lib/db";

/** Fails fast, with a useful message, when the local stack isn't running. */
export default async function globalSetup() {
  const down: string[] = [];
  for (const [name, url] of [["web", WEB_URL + "/signin"], ["http api", API_URL + "/"]] as const) {
    try {
      await fetch(url, { signal: AbortSignal.timeout(15_000) });
    } catch {
      down.push(`${name} (${url})`);
    }
  }
  try {
    sql("select 1");
  } catch {
    down.push("postgres (docker container)");
  }
  if (down.length) {
    throw new Error(`The local stack isn't reachable: ${down.join(", ")}. Start it with \`pnpm dev:local\` first.`);
  }
}
