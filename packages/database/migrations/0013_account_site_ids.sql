ALTER TABLE accounts ADD COLUMN site_ids TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(site_ids) AND json_type(site_ids) = 'array');
