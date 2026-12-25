CREATE INDEX idx_operation_log_module_occurred_at_id ON operation_log (module, occurred_at DESC, id DESC);
