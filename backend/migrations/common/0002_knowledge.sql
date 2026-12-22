CREATE TABLE assets (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    uploader TEXT NOT NULL REFERENCES users(id),
    name TEXT NOT NULL,
    media_type TEXT NOT NULL,
    size_bytes BIGINT NOT NULL,
    created_at BIGINT NOT NULL
);

CREATE TABLE items (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    parent TEXT REFERENCES items(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    author TEXT NOT NULL REFERENCES users(id),
    visibility TEXT NOT NULL CHECK (visibility IN ('workspace', 'private', 'restricted')),
    content TEXT NOT NULL,
    searchable TEXT NOT NULL,
    version BIGINT NOT NULL,
    epoch BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    asset_id TEXT REFERENCES assets(id) ON DELETE CASCADE
);

CREATE INDEX items_by_workspace ON items(workspace_id, updated_at);
CREATE INDEX items_by_parent ON items(parent);
CREATE INDEX items_by_asset ON items(asset_id);

CREATE TABLE grants (
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (item_id, user_id)
);

CREATE TABLE placements (
    board_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    PRIMARY KEY (board_id, id)
);

CREATE INDEX appearances ON placements(item_id);

CREATE TABLE relations (
    board_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    source_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    target_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    label TEXT NOT NULL,
    PRIMARY KEY (board_id, id)
);

CREATE INDEX backlinks ON relations(target_id);

CREATE TABLE revisions (
    id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    version BIGINT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id),
    agent_id TEXT,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    UNIQUE (item_id, version)
);

CREATE TABLE operations (
    board_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    operation_id TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id),
    version BIGINT NOT NULL,
    PRIMARY KEY (board_id, operation_id, user_id)
);

CREATE TABLE shares (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    issued_by TEXT NOT NULL REFERENCES users(id),
    nested BIGINT NOT NULL,
    created_at BIGINT NOT NULL
);

CREATE INDEX shares_by_item ON shares(item_id);
