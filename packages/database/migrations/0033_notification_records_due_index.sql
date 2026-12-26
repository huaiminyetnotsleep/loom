CREATE INDEX idx_notification_records_due ON notification_records (status, next_attempt_at, id);
