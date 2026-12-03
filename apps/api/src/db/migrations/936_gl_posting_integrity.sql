-- 936: general ledger posting integrity (Uber review, NOW theme 1).
--
-- 1. Exact balance. check_journal_balance() allowed a 0.01 difference, and
--    callers that round gross, net and tax separately (sales invoices in a
--    foreign currency) posted entries that were a cent out. GLService.post()
--    now rounds every line to the cent and books any rounding residue to
--    5203 Rounding Differences, so the trigger can require an exact balance.
-- 2. Posted entries are immutable. Lines of an entry can't be changed or
--    deleted, and an entry header can only move POSTED → VOIDED (with its
--    void fields) or get its reverses_entry_id tag. Corrections are new
--    entries (GLService.voidEntry posts the mirror image). Cascading deletes
--    (a tenant being removed) still work: they run at trigger depth > 0.
-- 3. posting_key: an optional, caller-chosen key for the business event that
--    produced the entry ("ar.invoice:<id>", "ar.payment:<id>"). Unique per
--    tenant among live entries, so a retried posting returns the entry it
--    already made instead of booking it twice. Voiding frees the key so the
--    corrected document can post again.

-- ── 5203 Rounding Differences, for every tenant with a chart of accounts ──
INSERT INTO chart_of_accounts (tenant_id, code, name, type, subtype, normal_balance, is_system)
SELECT DISTINCT c.tenant_id, '5203', 'Rounding Differences', 'EXPENSE', 'FINANCE_COST', 'DEBIT', true
FROM chart_of_accounts c
ON CONFLICT (tenant_id, code) DO NOTHING;

-- ── posting_key ──
ALTER TABLE journal_entries ADD COLUMN IF NOT EXISTS posting_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_journal_entries_posting_key
  ON journal_entries (tenant_id, posting_key)
  WHERE posting_key IS NOT NULL AND status = 'POSTED';

-- ── exact balance ──
CREATE OR REPLACE FUNCTION check_journal_balance() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_balance NUMERIC(18,2);
  v_je_id UUID;
BEGIN
  IF TG_OP = 'DELETE' THEN v_je_id := OLD.journal_entry_id; ELSE v_je_id := NEW.journal_entry_id; END IF;
  SELECT ABS(COALESCE(SUM(debit), 0) - COALESCE(SUM(credit), 0)) INTO v_balance
  FROM journal_lines WHERE journal_entry_id = v_je_id;
  IF v_balance <> 0 THEN
    RAISE EXCEPTION 'Journal entry % is unbalanced by %', v_je_id, v_balance;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END;
$$;

-- ── immutability ──
CREATE OR REPLACE FUNCTION journal_lines_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- A cascade (tenant or entry removal by the platform) runs inside an RI trigger.
  IF pg_trigger_depth() > 1 THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'Journal lines are immutable once posted; post a reversal instead (journal entry %)',
    COALESCE(OLD.journal_entry_id, NEW.journal_entry_id) USING ERRCODE = 'check_violation';
END;
$$;

DROP TRIGGER IF EXISTS trg_journal_lines_immutable ON journal_lines;
CREATE TRIGGER trg_journal_lines_immutable BEFORE UPDATE OR DELETE ON journal_lines
  FOR EACH ROW EXECUTE FUNCTION journal_lines_immutable();

CREATE OR REPLACE FUNCTION journal_entries_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF pg_trigger_depth() > 1 THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'DRAFT' THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'Journal entry % is posted and cannot be deleted; void it instead', OLD.entry_number USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'DRAFT' THEN RETURN NEW; END IF;
  -- Allowed on a posted entry: voiding it, and tagging a reversal.
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.entry_number IS DISTINCT FROM OLD.entry_number
     OR NEW.entry_date IS DISTINCT FROM OLD.entry_date
     OR NEW.source_module IS DISTINCT FROM OLD.source_module
     OR NEW.source_id IS DISTINCT FROM OLD.source_id
     OR NEW.entity_id IS DISTINCT FROM OLD.entity_id
     OR NEW.posting_key IS DISTINCT FROM OLD.posting_key
     OR NEW.posted_at IS DISTINCT FROM OLD.posted_at
     OR NEW.description IS DISTINCT FROM OLD.description
     OR NEW.reference IS DISTINCT FROM OLD.reference
     OR (NEW.status IS DISTINCT FROM OLD.status AND NOT (OLD.status = 'POSTED' AND NEW.status = 'VOIDED'))
     OR (OLD.voided_at IS NOT NULL AND (NEW.voided_at IS DISTINCT FROM OLD.voided_at OR NEW.void_reason IS DISTINCT FROM OLD.void_reason))
     OR (OLD.reverses_entry_id IS NOT NULL AND NEW.reverses_entry_id IS DISTINCT FROM OLD.reverses_entry_id)
  THEN
    RAISE EXCEPTION 'Journal entry % is posted; only voiding it is allowed', OLD.entry_number USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_journal_entries_immutable ON journal_entries;
CREATE TRIGGER trg_journal_entries_immutable BEFORE UPDATE OR DELETE ON journal_entries
  FOR EACH ROW EXECUTE FUNCTION journal_entries_immutable();
