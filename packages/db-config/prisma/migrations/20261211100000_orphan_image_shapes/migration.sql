-- Picture shapes whose file never arrived (the uploader left before the
-- upload went through): erased once they're older than the cutoff, like any
-- erase, so purge_erased_shapes removes them a day later.
CREATE OR REPLACE FUNCTION erase_orphan_image_shapes(cutoff TIMESTAMP(3)) RETURNS INTEGER LANGUAGE sql AS $$
  WITH gone AS (
    UPDATE "Chat" c
    SET erased = true, "updatedAt" = now()
    WHERE c.erased = false
      AND c."createdAt" < cutoff
      AND c.message LIKE '%"kind":"image"%'
      AND NOT EXISTS (
        SELECT 1 FROM "Image" i
        WHERE i."roomId" = c."roomId"
          AND i.id = substring(c.message from '"imageId":"([^"]{1,100})"')
      )
    RETURNING 1
  )
  SELECT count(*)::INTEGER FROM gone;
$$;
