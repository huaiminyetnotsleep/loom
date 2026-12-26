import type { OperationLogDetailDto, OperationLogSummaryDto } from '@loom/contracts/operation-logs'

/** 操作日志测试数据：默认一条域名编辑成功记录，按用例覆盖字段。 */
export function makeOperationLogSummary(
  overrides: Partial<OperationLogSummaryDto> = {},
): OperationLogSummaryDto {
  return {
    id: 101,
    occurred_at: '2026-12-25T12:00:00.000Z',
    module: 'domains',
    action: 'update',
    result: 'success',
    reason_code: null,
    client_ip: '203.0.113.10',
    device_type: 'desktop',
    browser: 'chrome',
    browser_version: '131.0.6778.86',
    os: 'macos',
    os_version: '15.1',
    object_id: 12,
    object_name: 'example.com',
    changed_fields: ['name'],
    target_count: null,
    ...overrides,
  }
}

export function makeOperationLogDetail(
  overrides: Partial<OperationLogDetailDto> = {},
): OperationLogDetailDto {
  return {
    ...makeOperationLogSummary(),
    targets: null,
    ...overrides,
  }
}
