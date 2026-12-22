CREATE TABLE request_events (
    sequence INTEGER PRIMARY KEY,
    request_id TEXT NOT NULL UNIQUE REFERENCES requests(id) ON DELETE CASCADE
);
