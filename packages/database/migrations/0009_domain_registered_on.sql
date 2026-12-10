ALTER TABLE domains ADD COLUMN registered_on TEXT CHECK (registered_on IS NULL OR length(registered_on) = 10);
