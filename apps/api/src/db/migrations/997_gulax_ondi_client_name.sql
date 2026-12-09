-- The garage product is now called Gulax (docs/gereji/GULAX_BUILD_PROMPT.md §5.0).
-- Only the name people see on the Ondi consent and sign-in screens changes;
-- the client_id 'hudumika-gereji', its secret and redirect URIs stay as they are.
UPDATE ondi_oauth_clients SET name = 'Gulax' WHERE client_id = 'hudumika-gereji' AND name IS DISTINCT FROM 'Gulax';
