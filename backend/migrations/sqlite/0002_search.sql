CREATE VIRTUAL TABLE item_search USING fts5(id UNINDEXED, searchable, tokenize = 'unicode61');

INSERT INTO item_search(id, searchable) SELECT id, searchable FROM items;

CREATE TRIGGER item_search_insert AFTER INSERT ON items BEGIN
    INSERT INTO item_search(id, searchable) VALUES (new.id, new.searchable);
END;

CREATE TRIGGER item_search_update AFTER UPDATE OF searchable ON items BEGIN
    DELETE FROM item_search WHERE id = old.id;
    INSERT INTO item_search(id, searchable) VALUES (new.id, new.searchable);
END;

CREATE TRIGGER item_search_delete AFTER DELETE ON items BEGIN
    DELETE FROM item_search WHERE id = old.id;
END;
