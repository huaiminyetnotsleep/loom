/**
 * 域名页沿用系统日期同步控制器；通用实现位于 system-settings，
 * 保留本文件的类型与导出别名以兼容现有调用与测试。
 */
export {
  createSystemDateSync as createDomainDateSync,
  MAX_SYSTEM_DATE_RECALIBRATIONS as MAX_DOMAIN_DATE_RECALIBRATIONS,
  type SystemDateSyncActions as DomainDateSyncActions,
  type SystemDateSyncController as DomainDateSyncController,
  type SystemDateSyncInput as DomainDateSyncInput,
  type SystemDateSyncTransition as DomainDateSyncTransition,
} from '@/components/system-settings/system-date-sync'
