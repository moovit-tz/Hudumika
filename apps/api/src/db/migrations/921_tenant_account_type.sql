ALTER TABLE tenants ADD COLUMN account_type text CHECK (account_type IN ('individual', 'company'));
