CREATE TRIGGER domains_clear_accounts_on_account_sites_change
AFTER UPDATE OF site_ids ON accounts
WHEN OLD.site_ids IS NOT NEW.site_ids
BEGIN
  UPDATE domains
  SET registrar_account_id = NULL
  WHERE registrar_account_id = NEW.id
    AND json_array_length(NEW.site_ids) > 0
    AND NOT EXISTS (
      SELECT 1 FROM json_each(NEW.site_ids) AS je WHERE je.value = registrar_site_id
    );
  UPDATE domains
  SET dns_account_id = NULL
  WHERE dns_account_id = NEW.id
    AND json_array_length(NEW.site_ids) > 0
    AND NOT EXISTS (
      SELECT 1 FROM json_each(NEW.site_ids) AS je WHERE je.value = dns_site_id
    );
END;
