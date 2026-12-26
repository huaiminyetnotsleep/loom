CREATE TABLE notification_channels (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL CHECK (type IN ('webhook', 'telegram', 'discord', 'feishu', 'dingtalk')),
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 50),
  config_encrypted TEXT NOT NULL CHECK (length(config_encrypted) > 0),
  hint TEXT NOT NULL CHECK (length(hint) > 0),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
