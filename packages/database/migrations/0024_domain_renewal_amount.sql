ALTER TABLE domains ADD COLUMN renewal_amount INTEGER CHECK (renewal_amount IS NULL OR (renewal_amount >= 0 AND renewal_amount <= 10000000000));
