-- 922_seal_lot_source_container.sql
-- Links each lot created at devanning/tally to the container visit
-- (seal_containers row) it came out of, so a container's visit history can
-- list the lots it produced and a lot can name its box. Nullable: lots
-- received without a container (manual receipts, transfers) have none, and
-- existing lots are not backfilled because no reliable source link exists.
ALTER TABLE seal_lots
  ADD COLUMN IF NOT EXISTS source_container_id UUID REFERENCES seal_containers(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_seal_lots_source_container
  ON seal_lots(tenant_id, source_container_id) WHERE source_container_id IS NOT NULL;
