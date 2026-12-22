CREATE TABLE revision_state (
    revision_id TEXT PRIMARY KEY REFERENCES revisions(id) ON DELETE CASCADE,
    state BYTEA NOT NULL
);
