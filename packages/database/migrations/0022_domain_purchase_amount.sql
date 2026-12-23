ALTER TABLE domains ADD COLUMN purchase_amount INTEGER CHECK (purchase_amount IS NULL OR (purchase_amount >= 0 AND purchase_amount <= 10000000000));
