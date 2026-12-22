CREATE TABLE oauth_clients (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    redirects TEXT NOT NULL,
    created_at BIGINT NOT NULL
);

CREATE TABLE oauth_codes (
    code_hash TEXT PRIMARY KEY,
    client_id TEXT NOT NULL REFERENCES oauth_clients(id),
    user_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    scopes TEXT NOT NULL,
    challenge TEXT NOT NULL,
    redirect_uri TEXT NOT NULL,
    expires_at BIGINT NOT NULL,
    FOREIGN KEY (workspace_id, user_id) REFERENCES members(workspace_id, user_id) ON DELETE CASCADE
);

CREATE TABLE agents (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    client_id TEXT REFERENCES oauth_clients(id),
    name TEXT NOT NULL,
    scopes TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    expires_at BIGINT NOT NULL,
    FOREIGN KEY (workspace_id, user_id) REFERENCES members(workspace_id, user_id) ON DELETE CASCADE
);

CREATE INDEX agents_by_workspace ON agents(workspace_id, user_id);

CREATE TABLE rules (
    id TEXT PRIMARY KEY,
    board_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    group_id TEXT NOT NULL,
    instruction TEXT NOT NULL
);

CREATE TABLE requests (
    id TEXT PRIMARY KEY,
    board_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id),
    agent_id TEXT REFERENCES agents(id) ON DELETE CASCADE,
    rule_id TEXT REFERENCES rules(id) ON DELETE SET NULL,
    selection TEXT NOT NULL,
    instruction TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'claimed', 'resolved', 'cancelled')),
    result TEXT NOT NULL,
    created_at BIGINT NOT NULL
);

CREATE INDEX requests_by_board ON requests(board_id, created_at);
CREATE INDEX requests_by_agent ON requests(agent_id, status);
