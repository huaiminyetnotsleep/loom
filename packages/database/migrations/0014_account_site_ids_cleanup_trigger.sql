CREATE TRIGGER accounts_remove_deleted_site
AFTER DELETE ON sites
BEGIN
  UPDATE accounts
  SET site_ids = (SELECT json_group_array(je.value) FROM json_each(accounts.site_ids) AS je WHERE je.value <> OLD.id)
  WHERE EXISTS (SELECT 1 FROM json_each(accounts.site_ids) AS je WHERE je.value = OLD.id);
END;
