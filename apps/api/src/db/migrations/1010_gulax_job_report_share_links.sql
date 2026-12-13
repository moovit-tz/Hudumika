-- Gulax job report links: a customer-facing, read-only, expiring link to one job card's report
-- (what was done at each step, the proof attached, and — only if the sharer allows — the prices).
-- Same table, hashing, expiry and audit as the passport and contractor links (migration 967).
ALTER TABLE gereji_share_links DROP CONSTRAINT IF EXISTS gereji_share_links_kind_check;
ALTER TABLE gereji_share_links ADD CONSTRAINT gereji_share_links_kind_check
  CHECK (kind IN ('passport', 'contractor_job', 'job_report'));
