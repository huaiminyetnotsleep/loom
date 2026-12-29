CREATE TABLE task_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_type TEXT NOT NULL CHECK (task_type IN ('notification_tick', 'cleanup', 'manual_notification_test', 'manual_domain_expiry_reminder')),
  trigger_source TEXT NOT NULL CHECK (trigger_source IN ('schedule', 'startup', 'manual')),
  runtime TEXT NOT NULL CHECK (runtime IN ('node', 'worker')),
  result TEXT NOT NULL CHECK (result IN ('running', 'success', 'no_work', 'skipped', 'partial', 'failed')),
  error_code TEXT CHECK (error_code IS NULL OR error_code IN ('invalid_config', 'rejected', 'rate_limited', 'timeout', 'network', 'http_error', 'unknown', 'settings_corrupted', 'settings_unavailable', 'timezone_corrupted', 'timezone_unavailable', 'storage_error')),
  request_id TEXT CHECK (request_id IS NULL OR length(request_id) BETWEEN 8 AND 128),
  request_intent TEXT CHECK (request_intent IS NULL OR length(request_intent) = 43),
  planned_at TEXT CHECK (planned_at IS NULL OR length(planned_at) = 24),
  started_at TEXT NOT NULL CHECK (length(started_at) = 24),
  finished_at TEXT CHECK (finished_at IS NULL OR length(finished_at) = 24),
  duration_ms INTEGER CHECK (duration_ms IS NULL OR (duration_ms >= 0 AND duration_ms <= 9007199254740991)),
  steps TEXT CHECK (steps IS NULL OR (json_valid(steps) AND json_type(steps) = 'array')),
  channels TEXT CHECK (channels IS NULL OR (json_valid(channels) AND json_type(channels) = 'array')),
  summary TEXT CHECK (summary IS NULL OR (json_valid(summary) AND json_type(summary) = 'object')),
  CHECK (
    (task_type = 'notification_tick' AND trigger_source = 'schedule')
    OR (task_type = 'cleanup' AND trigger_source IN ('schedule', 'startup'))
    OR (task_type IN ('manual_notification_test', 'manual_domain_expiry_reminder') AND trigger_source = 'manual')
  ),
  CHECK ((trigger_source = 'manual' AND request_id IS NOT NULL) OR (trigger_source <> 'manual' AND request_id IS NULL)),
  CHECK (request_intent IS NULL OR trigger_source = 'manual'),
  CHECK (
    (result = 'running' AND finished_at IS NULL AND duration_ms IS NULL AND error_code IS NULL AND steps IS NULL AND channels IS NULL AND summary IS NULL)
    OR (result <> 'running' AND finished_at IS NOT NULL AND duration_ms IS NOT NULL AND summary IS NOT NULL)
  ),
  CHECK ((result = 'failed' AND error_code IS NOT NULL) OR result = 'partial' OR (result IN ('running', 'success', 'no_work', 'skipped') AND error_code IS NULL)),
  CHECK (steps IS NULL OR task_type IN ('notification_tick', 'cleanup')),
  CHECK (channels IS NULL OR task_type IN ('manual_notification_test', 'manual_domain_expiry_reminder'))
);
