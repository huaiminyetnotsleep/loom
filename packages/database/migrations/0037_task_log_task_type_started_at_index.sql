CREATE INDEX idx_task_log_task_type_started_at_id ON task_log (task_type, started_at DESC, id DESC);
