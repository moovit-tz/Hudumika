-- 933: explicit tool-access mode per agent identity.
--
-- Until now an agent was "restricted" only because agent_tool_grants rows
-- existed for it (agent-grants.service.ts). That made restriction an
-- accident of row presence: anything that deleted the rows — a cleanup of
-- expired grants, a manual fix, a future bulk tool rename — silently gave
-- the agent every tool. The mode is now stored, so an agent that is
-- restricted stays restricted even with zero usable grants (= no tools).
--
-- Backfill keeps today's behaviour exactly: agents that already have grant
-- rows become 'restricted'; everyone else stays 'unrestricted'.

ALTER TABLE agent_identities
  ADD COLUMN IF NOT EXISTS tool_access TEXT NOT NULL DEFAULT 'unrestricted';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'agent_identities_tool_access_check'
  ) THEN
    ALTER TABLE agent_identities
      ADD CONSTRAINT agent_identities_tool_access_check CHECK (tool_access IN ('unrestricted', 'restricted'));
  END IF;
END $$;

UPDATE agent_identities ai
   SET tool_access = 'restricted', updated_at = now()
 WHERE tool_access = 'unrestricted'
   AND EXISTS (SELECT 1 FROM agent_tool_grants g WHERE g.agent_id = ai.id AND g.tenant_id = ai.tenant_id);
