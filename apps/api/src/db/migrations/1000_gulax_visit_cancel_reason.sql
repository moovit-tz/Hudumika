-- Gulax: an expected yard visit can be cancelled before the vehicle arrives; the
-- reason is kept on the visit (status 'cancelled' already exists, migration 951).
ALTER TABLE gereji_visits ADD COLUMN IF NOT EXISTS cancel_reason TEXT;
