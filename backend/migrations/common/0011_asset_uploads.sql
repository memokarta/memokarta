CREATE TABLE asset_uploads (
    token_hash TEXT PRIMARY KEY,
    asset_id TEXT NOT NULL UNIQUE,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    expires_at BIGINT NOT NULL
);

CREATE INDEX asset_uploads_by_agent ON asset_uploads(agent_id);
CREATE INDEX asset_uploads_by_expiry ON asset_uploads(expires_at);
