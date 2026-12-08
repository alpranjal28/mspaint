import { prismaClient } from "@repo/db-config";

// Erased shapes stay a day, so undo can bring them back, then go for good,
// with the comments on them (see purge_erased_shapes in the migrations).
const ERASED_KEEP_MS = 24 * 60 * 60 * 1000;
const EVERY_MS = 60 * 60 * 1000;

export function startPurge() {
  setInterval(async () => {
    const cutoff = new Date(Date.now() - ERASED_KEEP_MS);
    try {
      const [row] = await prismaClient.$queryRaw<{ n: number }[]>`SELECT purge_erased_shapes(${cutoff}::timestamp(3)) AS n`;
      if (row?.n) console.log(`Permanently deleted ${row.n} shapes (erased > 24h), with their comments`);
    } catch (err) {
      console.error("Error during permanent shape cleanup:", err);
    }
  }, EVERY_MS);
}
