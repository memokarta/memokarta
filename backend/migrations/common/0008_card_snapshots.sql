ALTER TABLE items ADD COLUMN master_version BIGINT
    CHECK (master_version IS NULL OR (kind = 'derivative' AND parent IS NOT NULL AND master_version > 0));
