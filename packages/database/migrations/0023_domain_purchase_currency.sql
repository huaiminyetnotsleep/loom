ALTER TABLE domains ADD COLUMN purchase_currency TEXT CHECK (purchase_currency IS NULL OR length(purchase_currency) = 3);
