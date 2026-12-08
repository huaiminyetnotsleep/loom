CREATE TABLE login_attempt (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  failure_count INTEGER NOT NULL,
  window_started_at TEXT NOT NULL
);
