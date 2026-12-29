// 由 scripts/gen-d1-migrations.mjs 依据 packages/database/migrations 自动生成，请勿手改。
import type { Migration } from '@loom/database/d1-migrations'
import m0001 from '../../../../packages/database/migrations/0001_domains.sql'
import m0002 from '../../../../packages/database/migrations/0002_notes.sql'
import m0003 from '../../../../packages/database/migrations/0003_app_user.sql'
import m0004 from '../../../../packages/database/migrations/0004_auth_session.sql'
import m0005 from '../../../../packages/database/migrations/0005_login_attempt.sql'
import m0006 from '../../../../packages/database/migrations/0006_login_rate_limit.sql'
import m0007 from '../../../../packages/database/migrations/0007_drop_login_attempt.sql'
import m0008 from '../../../../packages/database/migrations/0008_domain_tags.sql'
import m0009 from '../../../../packages/database/migrations/0009_domain_registered_on.sql'
import m0010 from '../../../../packages/database/migrations/0010_sites.sql'
import m0011 from '../../../../packages/database/migrations/0011_accounts.sql'
import m0012 from '../../../../packages/database/migrations/0012_site_favorites.sql'
import m0013 from '../../../../packages/database/migrations/0013_account_site_ids.sql'
import m0014 from '../../../../packages/database/migrations/0014_account_site_ids_cleanup_trigger.sql'
import m0015 from '../../../../packages/database/migrations/0015_domain_registrar_site.sql'
import m0016 from '../../../../packages/database/migrations/0016_domain_registrar_account.sql'
import m0017 from '../../../../packages/database/migrations/0017_domain_dns_site.sql'
import m0018 from '../../../../packages/database/migrations/0018_domain_dns_account.sql'
import m0019 from '../../../../packages/database/migrations/0019_domains_clear_accounts_of_deleted_site.sql'
import m0020 from '../../../../packages/database/migrations/0020_domains_clear_accounts_on_account_sites_change.sql'
import m0021 from '../../../../packages/database/migrations/0021_domain_is_free.sql'
import m0022 from '../../../../packages/database/migrations/0022_domain_purchase_amount.sql'
import m0023 from '../../../../packages/database/migrations/0023_domain_purchase_currency.sql'
import m0024 from '../../../../packages/database/migrations/0024_domain_renewal_amount.sql'
import m0025 from '../../../../packages/database/migrations/0025_domain_renewal_currency.sql'
import m0026 from '../../../../packages/database/migrations/0026_operation_log.sql'
import m0027 from '../../../../packages/database/migrations/0027_operation_log_occurred_at_index.sql'
import m0028 from '../../../../packages/database/migrations/0028_operation_log_module_index.sql'
import m0029 from '../../../../packages/database/migrations/0029_app_settings.sql'
import m0030 from '../../../../packages/database/migrations/0030_notification_channels.sql'
import m0031 from '../../../../packages/database/migrations/0031_notification_records.sql'
import m0032 from '../../../../packages/database/migrations/0032_notification_records_channel_event_index.sql'
import m0033 from '../../../../packages/database/migrations/0033_notification_records_due_index.sql'
import m0034 from '../../../../packages/database/migrations/0034_notification_records_created_at_index.sql'
import m0035 from '../../../../packages/database/migrations/0035_task_log.sql'
import m0036 from '../../../../packages/database/migrations/0036_task_log_started_at_index.sql'
import m0037 from '../../../../packages/database/migrations/0037_task_log_task_type_started_at_index.sql'
import m0038 from '../../../../packages/database/migrations/0038_task_log_request_id_unique.sql'

export const D1_MIGRATIONS: Migration[] = [
  { name: '0001_domains.sql', sql: m0001 },
  { name: '0002_notes.sql', sql: m0002 },
  { name: '0003_app_user.sql', sql: m0003 },
  { name: '0004_auth_session.sql', sql: m0004 },
  { name: '0005_login_attempt.sql', sql: m0005 },
  { name: '0006_login_rate_limit.sql', sql: m0006 },
  { name: '0007_drop_login_attempt.sql', sql: m0007 },
  { name: '0008_domain_tags.sql', sql: m0008 },
  { name: '0009_domain_registered_on.sql', sql: m0009 },
  { name: '0010_sites.sql', sql: m0010 },
  { name: '0011_accounts.sql', sql: m0011 },
  { name: '0012_site_favorites.sql', sql: m0012 },
  { name: '0013_account_site_ids.sql', sql: m0013 },
  { name: '0014_account_site_ids_cleanup_trigger.sql', sql: m0014 },
  { name: '0015_domain_registrar_site.sql', sql: m0015 },
  { name: '0016_domain_registrar_account.sql', sql: m0016 },
  { name: '0017_domain_dns_site.sql', sql: m0017 },
  { name: '0018_domain_dns_account.sql', sql: m0018 },
  { name: '0019_domains_clear_accounts_of_deleted_site.sql', sql: m0019 },
  { name: '0020_domains_clear_accounts_on_account_sites_change.sql', sql: m0020 },
  { name: '0021_domain_is_free.sql', sql: m0021 },
  { name: '0022_domain_purchase_amount.sql', sql: m0022 },
  { name: '0023_domain_purchase_currency.sql', sql: m0023 },
  { name: '0024_domain_renewal_amount.sql', sql: m0024 },
  { name: '0025_domain_renewal_currency.sql', sql: m0025 },
  { name: '0026_operation_log.sql', sql: m0026 },
  { name: '0027_operation_log_occurred_at_index.sql', sql: m0027 },
  { name: '0028_operation_log_module_index.sql', sql: m0028 },
  { name: '0029_app_settings.sql', sql: m0029 },
  { name: '0030_notification_channels.sql', sql: m0030 },
  { name: '0031_notification_records.sql', sql: m0031 },
  { name: '0032_notification_records_channel_event_index.sql', sql: m0032 },
  { name: '0033_notification_records_due_index.sql', sql: m0033 },
  { name: '0034_notification_records_created_at_index.sql', sql: m0034 },
  { name: '0035_task_log.sql', sql: m0035 },
  { name: '0036_task_log_started_at_index.sql', sql: m0036 },
  { name: '0037_task_log_task_type_started_at_index.sql', sql: m0037 },
  { name: '0038_task_log_request_id_unique.sql', sql: m0038 },
]
