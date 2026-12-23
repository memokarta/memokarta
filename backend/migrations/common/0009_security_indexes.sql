CREATE INDEX login_challenges_by_expiry ON login_challenges(expires_at);
CREATE INDEX sessions_by_expiry ON sessions(expires_at);
CREATE INDEX oauth_codes_by_expiry ON oauth_codes(expires_at);
CREATE INDEX oauth_clients_by_created ON oauth_clients(created_at);
