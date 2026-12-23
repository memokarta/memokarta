CREATE TABLE document_assets (
    document_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    PRIMARY KEY (document_id, asset_id)
);

CREATE INDEX document_assets_by_asset ON document_assets(asset_id);
