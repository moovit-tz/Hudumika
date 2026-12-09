-- 995: what a repairing workshop may know about the policy behind a claim.
--
-- The workshop can be a third workspace that is party to the claim but not to the policy binding,
-- its quote or the quote request (those carry premium, commission and the holder's identity
-- documents). Rather than widening row-level security on those, the claim keeps the few policy
-- facts a repair needs, copied when the claim is reported.
ALTER TABLE gereji_ins_claims ADD COLUMN IF NOT EXISTS policy_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb;
