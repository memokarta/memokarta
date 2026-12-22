ALTER TABLE agents ADD COLUMN grant_until BIGINT;
CREATE TABLE refresh_tokens (
    token_hash TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
    rotated_at BIGINT
);
CREATE INDEX refresh_by_agent ON refresh_tokens(agent_id);
