import { prismaClient } from "@repo/db-config";
import { IMAGE_ARRIVAL_MS } from "./routes/images.js";

// Erased shapes stay a day, so undo can bring them back, then go for good,
// with the comments on them (see purge_erased_shapes in the migrations).
// Images no shape uses go after the same day (purge_unused_images). Picture
// shapes whose file never arrived are erased after an hour first
// (erase_orphan_image_shapes), so they go the same way.
const ERASED_KEEP_MS = 24 * 60 * 60 * 1000;
const EVERY_MS = 60 * 60 * 1000;

export function startPurge() {
  setInterval(async () => {
    const cutoff = new Date(Date.now() - ERASED_KEEP_MS);
    try {
      const late = new Date(Date.now() - IMAGE_ARRIVAL_MS);
      const [orphans] = await prismaClient.$queryRaw<{ n: number }[]>`SELECT erase_orphan_image_shapes(${late}::timestamp(3)) AS n`;
      if (orphans?.n) console.log(`Erased ${orphans.n} picture shapes whose image never arrived`);
      const [row] = await prismaClient.$queryRaw<{ n: number }[]>`SELECT purge_erased_shapes(${cutoff}::timestamp(3)) AS n`;
      if (row?.n) console.log(`Permanently deleted ${row.n} shapes (erased > 24h), with their comments`);
      // Then images no shape uses (after the shapes, which may have held them).
      const [img] = await prismaClient.$queryRaw<{ n: number }[]>`SELECT purge_unused_images(${cutoff}::timestamp(3)) AS n`;
      if (img?.n) console.log(`Deleted ${img.n} images no shape uses`);
    } catch (err) {
      console.error("Error during permanent shape cleanup:", err);
    }
  }, EVERY_MS);
}
