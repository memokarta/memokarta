ALTER TABLE rules ADD COLUMN trigger_source TEXT NOT NULL DEFAULT 'workspace'
    CHECK (trigger_source IN ('mine', 'workspace'));

CREATE INDEX rules_by_board ON rules(board_id);
