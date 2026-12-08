-- CreateTable
CREATE TABLE "Image" (
    "id" TEXT NOT NULL,
    "roomId" INTEGER NOT NULL,
    "userId" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Image_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Image_roomId_createdAt_idx" ON "Image"("roomId", "createdAt");

-- AddForeignKey
ALTER TABLE "Image" ADD CONSTRAINT "Image_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Image" ADD CONSTRAINT "Image_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Images no shape uses any more, uploaded before `cutoff`: an upload whose
-- shape was never saved, or whose shapes are all purged. Erased shapes still
-- hold theirs (undo brings them back) until the shape purge takes them.
-- Copies of a shape share its image, so every row of the room is checked.
CREATE OR REPLACE FUNCTION purge_unused_images(cutoff TIMESTAMP(3)) RETURNS INTEGER LANGUAGE sql AS $$
  WITH gone AS (
    DELETE FROM "Image" i
    WHERE i."createdAt" < cutoff
      AND NOT EXISTS (
        SELECT 1 FROM "Chat" c
        WHERE c."roomId" = i."roomId" AND c.message LIKE '%"imageId":"' || i.id || '"%'
      )
    RETURNING 1
  )
  SELECT count(*)::INTEGER FROM gone;
$$;
