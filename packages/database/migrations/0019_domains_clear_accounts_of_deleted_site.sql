CREATE TRIGGER domains_clear_deleted_site_accounts
BEFORE DELETE ON sites
BEGIN
  UPDATE domains
  SET registrar_account_id = NULL
  WHERE registrar_site_id = OLD.id;
  UPDATE domains
  SET dns_account_id = NULL
  WHERE dns_site_id = OLD.id;
END;
