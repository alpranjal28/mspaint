-- View-only share code. Nullable: existing rooms get one from the API the
-- next time their owner loads the rooms list.
ALTER TABLE "Room" ADD COLUMN "viewCode" TEXT;

-- Several NULLs are allowed under a unique index in Postgres.
CREATE UNIQUE INDEX "Room_viewCode_key" ON "Room"("viewCode");
