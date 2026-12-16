ALTER TABLE domains ADD COLUMN registrar_account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL;
