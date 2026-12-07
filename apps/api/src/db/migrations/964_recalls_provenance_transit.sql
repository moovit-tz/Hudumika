-- 964: Batch holds, recalls, provenance evidence and stock in transit.
--
-- inventory_batch_holds   Platform-wide: while a hold is active, InventoryService.recordMovement
--                         refuses to *issue* that item/batch from anywhere (POS, Gereji counter
--                         and marketplace orders, workshop part issues, pharmacy). Moving it to
--                         quarantine, between locations or back to the supplier is still allowed.
-- gereji_recalls          A manufacturer/supplier recall of one item's batches; opening one places
--                         the holds. Accounting is derived from stock movements, never typed in.
-- gereji_recall_actions   Append-only: quarantine moves, outreach, returns, replacements, notices.
-- gereji_provenance_evidence  Append-only evidence per item/batch: who issued it, who verified it,
--                         how, when, with what result. The status (verified genuine, supplier-
--                         declared, approved alternative, remanufactured, unverified, suspect) is
--                         derived from it (lib/gereji-provenance.ts); a scan alone never verifies.
-- gereji_stock_transfers  Branch transfers with a real in-transit leg: dispatch moves stock into a
--                         transit location, receipt moves it on to the destination.

CREATE TABLE IF NOT EXISTS inventory_batch_holds (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  item_id      UUID NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
  batch_no     TEXT NOT NULL,
  reason       TEXT NOT NULL,
  source       TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('recall','quality','manual')),
  source_id    UUID,
  status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','released')),
  held_by      UUID REFERENCES users(id) ON DELETE SET NULL,
  held_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  released_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  released_at  TIMESTAMPTZ,
  release_note TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_inventory_batch_holds_active ON inventory_batch_holds(tenant_id, item_id, batch_no) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS gereji_recalls (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  recall_number    TEXT NOT NULL,
  item_id          UUID NOT NULL REFERENCES inventory_items(id),
  batch_nos        TEXT[] NOT NULL CHECK (cardinality(batch_nos) > 0),
  issuer           TEXT NOT NULL,
  issuer_reference TEXT,
  reason           TEXT NOT NULL,
  severity         TEXT NOT NULL DEFAULT 'safety' CHECK (severity IN ('safety','quality','regulatory','precautionary')),
  remedy           TEXT,
  status           TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  opened_by        UUID REFERENCES users(id) ON DELETE SET NULL,
  opened_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_by        UUID REFERENCES users(id) ON DELETE SET NULL,
  closed_at        TIMESTAMPTZ,
  close_note       TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_recall_number ON gereji_recalls(tenant_id, recall_number);

CREATE TABLE IF NOT EXISTS gereji_recall_actions (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  recall_id    UUID NOT NULL REFERENCES gereji_recalls(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL CHECK (kind IN ('opened','quarantined','outreach','unit_returned','unit_replaced','public_notice','note','closed')),
  target_type  TEXT CHECK (target_type IN ('location','customer','vehicle','store_order','pos_sale','job_card','transfer','anonymous')),
  target_id    TEXT,
  qty          NUMERIC(14,3),
  detail       JSONB NOT NULL DEFAULT '{}'::jsonb,
  actor_id     UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gereji_recall_actions ON gereji_recall_actions(tenant_id, recall_id, created_at);

CREATE TABLE IF NOT EXISTS gereji_provenance_evidence (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  item_id        UUID NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
  batch_no       TEXT NOT NULL DEFAULT '',
  kind           TEXT NOT NULL CHECK (kind IN ('supplier_declaration','manufacturer_certificate','manufacturer_portal_check','lab_test',
                   'physical_inspection','identifier_scan','remanufacture_certificate','alternative_approval','suspect_report')),
  issuer         TEXT,
  verifier_id    UUID REFERENCES users(id) ON DELETE SET NULL,
  verifier_name  TEXT,
  method         TEXT NOT NULL,
  checked_on     DATE NOT NULL,
  result         TEXT NOT NULL CHECK (result IN ('pass','fail','inconclusive')),
  document_ref   TEXT,
  notes          TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gereji_provenance ON gereji_provenance_evidence(tenant_id, item_id, batch_no, checked_on);

CREATE TABLE IF NOT EXISTS gereji_stock_transfers (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  transfer_number     TEXT NOT NULL,
  item_id             UUID NOT NULL REFERENCES inventory_items(id),
  batch_no            TEXT NOT NULL DEFAULT '',
  qty                 NUMERIC(14,3) NOT NULL CHECK (qty > 0),
  from_location_id    UUID NOT NULL REFERENCES inventory_locations(id),
  to_location_id      UUID NOT NULL REFERENCES inventory_locations(id),
  transit_location_id UUID NOT NULL REFERENCES inventory_locations(id),
  status              TEXT NOT NULL DEFAULT 'in_transit' CHECK (status IN ('in_transit','received')),
  dispatch_movement_id BIGINT, receive_movement_id BIGINT,
  dispatched_by       UUID REFERENCES users(id) ON DELETE SET NULL,
  dispatched_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  received_by         UUID REFERENCES users(id) ON DELETE SET NULL,
  received_at         TIMESTAMPTZ,
  request_key         TEXT,
  CHECK (from_location_id <> to_location_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_stock_transfer_number ON gereji_stock_transfers(tenant_id, transfer_number);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_stock_transfer_key ON gereji_stock_transfers(tenant_id, request_key) WHERE request_key IS NOT NULL;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['inventory_batch_holds','gereji_recalls','gereji_recall_actions','gereji_provenance_evidence','gereji_stock_transfers'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid)', t);
  END LOOP;
END $$;

DROP TRIGGER IF EXISTS gereji_recall_actions_append_only ON gereji_recall_actions;
CREATE TRIGGER gereji_recall_actions_append_only BEFORE UPDATE OR DELETE ON gereji_recall_actions
  FOR EACH ROW WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION hudumika_append_only();
DROP TRIGGER IF EXISTS gereji_provenance_evidence_append_only ON gereji_provenance_evidence;
CREATE TRIGGER gereji_provenance_evidence_append_only BEFORE UPDATE OR DELETE ON gereji_provenance_evidence
  FOR EACH ROW WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION hudumika_append_only();
