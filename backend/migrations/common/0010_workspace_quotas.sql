ALTER TABLE users ADD COLUMN operator BIGINT NOT NULL DEFAULT 0;
ALTER TABLE workspaces ADD COLUMN storage_quota_bytes BIGINT;
ALTER TABLE workspaces ADD COLUMN member_limit BIGINT;
ALTER TABLE workspaces ADD COLUMN item_limit BIGINT;
