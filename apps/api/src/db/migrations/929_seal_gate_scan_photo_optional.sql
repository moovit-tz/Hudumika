-- 929_seal_gate_scan_photo_optional.sql
-- A gate scan can be a number a clerk typed from the box, with no camera
-- photo behind it. 927 made image_url NOT NULL, which forced callers to send
-- a made-up URL. Allow NULL; existing rows are unaffected.
ALTER TABLE seal_gate_ocr_scans ALTER COLUMN image_url DROP NOT NULL;
