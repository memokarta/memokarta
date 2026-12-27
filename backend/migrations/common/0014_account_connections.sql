-- Existing approvals retain their original scope. Account grants use the
-- user's permanent Personal membership as their default workspace.
ALTER TABLE agents ADD COLUMN account_access BIGINT NOT NULL DEFAULT 0;
ALTER TABLE oauth_codes ADD COLUMN account_access BIGINT NOT NULL DEFAULT 0;
CREATE INDEX agents_by_user ON agents(user_id);
