CREATE INDEX item_search ON items USING GIN (to_tsvector('simple', searchable));
