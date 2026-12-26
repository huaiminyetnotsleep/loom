CREATE TABLE notification_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id INTEGER NOT NULL REFERENCES notification_channels(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK (event_type IN ('domain_expiry_digest', 'operation')),
  event_key TEXT NOT NULL CHECK (length(trim(event_key)) > 0),
  payload TEXT NOT NULL CHECK (json_valid(payload) AND json_type(payload) = 'object'),
  status TEXT NOT NULL CHECK (status IN ('pending', 'sending', 'sent', 'failed', 'expired', 'cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  next_attempt_at TEXT,
  last_error TEXT CHECK (last_error IS NULL OR last_error IN ('invalid_config', 'rejected', 'rate_limited', 'timeout', 'network', 'http_error', 'unknown')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  sent_at TEXT,
  CHECK (status <> 'pending' OR next_attempt_at IS NOT NULL)
);
