ALTER TABLE domains ADD COLUMN renewal_currency TEXT CHECK (renewal_currency IS NULL OR length(renewal_currency) = 3);
