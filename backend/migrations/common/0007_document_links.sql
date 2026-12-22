CREATE TABLE document_links (
    document_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    PRIMARY KEY (document_id, item_id)
);

CREATE INDEX document_backlinks ON document_links(item_id);
