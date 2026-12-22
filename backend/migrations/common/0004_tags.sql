CREATE TABLE tags (
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    PRIMARY KEY (item_id, name)
);

CREATE INDEX tags_by_name ON tags(name);
