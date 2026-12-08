CREATE TABLE auth_session (
  token_hash TEXT PRIMARY KEY,
  expires_at TEXT NOT NULL
);
