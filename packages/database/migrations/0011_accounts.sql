CREATE TABLE accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT CHECK (length(name) <= 100),
  identifier TEXT NOT NULL CHECK (length(trim(identifier)) > 0 AND length(identifier) <= 254),
  email TEXT CHECK (length(email) <= 254),
  tags TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags) AND json_type(tags) = 'array'),
  password_location TEXT CHECK (length(password_location) <= 200),
  notes TEXT CHECK (length(notes) <= 500),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
