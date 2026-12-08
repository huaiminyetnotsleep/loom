CREATE TABLE domains (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE CHECK (length(trim(name)) > 0),
  expires_on TEXT NOT NULL CHECK (length(expires_on) = 10)
);
