-- Erased shapes are kept a while so undo can bring them back, then purged.
-- This does the purge in one statement: the erased rows older than `cutoff`,
-- and the comments (with their mentions) on shapes that are now gone for good,
-- meaning no live row is left for them. Returns how many shape rows went.
-- The HTTP server calls it every hour; tests call it directly.
CREATE OR REPLACE FUNCTION purge_erased_shapes(cutoff TIMESTAMP(3)) RETURNS INTEGER
LANGUAGE sql AS $$
  WITH purged AS (
    DELETE FROM "Chat"
    WHERE erased AND "updatedAt" < cutoff
    RETURNING "roomId", "shapeId"
  ),
  orphaned AS (
    SELECT c.id
    FROM "Comment" c
    JOIN (SELECT DISTINCT "roomId", "shapeId" FROM purged WHERE "shapeId" IS NOT NULL) p
      ON p."roomId" = c."roomId" AND p."shapeId" = c."shapeId"
    WHERE NOT EXISTS (
      SELECT 1 FROM "Chat" k
      WHERE k."roomId" = c."roomId" AND k."shapeId" = c."shapeId" AND NOT k.erased
    )
  ),
  mentions AS (
    DELETE FROM "CommentMention" WHERE "commentId" IN (SELECT id FROM orphaned)
  ),
  comments AS (
    DELETE FROM "Comment" WHERE id IN (SELECT id FROM orphaned)
  )
  SELECT count(*)::INTEGER FROM purged;
$$;
