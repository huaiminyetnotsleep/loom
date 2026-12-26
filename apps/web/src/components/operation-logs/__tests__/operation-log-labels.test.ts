import { describe, expect, it } from 'vitest'
import {
  OPERATION_LOG_ACTIONS,
  OPERATION_LOG_ACTIONS_BY_MODULE,
  OPERATION_LOG_BROWSERS,
  OPERATION_LOG_CHANGED_FIELDS,
  OPERATION_LOG_DEVICE_TYPES,
  OPERATION_LOG_MODULES,
  OPERATION_LOG_OPERATING_SYSTEMS,
  OPERATION_LOG_REASON_CODES,
  OPERATION_LOG_RESULTS,
  type OperationLogTarget,
} from '@loom/contracts/operation-logs'
import {
  describeOperationLogTarget,
  formatOperationLogBrowser,
  formatOperationLogDeviceType,
  formatOperationLogOperatingSystem,
  OPERATION_LOG_MODULE_LABELS,
  OPERATION_LOG_RESULT_LABELS,
  OPERATION_LOG_TARGET_PAGE_SIZE,
  operationLogActionLabel,
  operationLogActionOptions,
  operationLogActionTypeLabel,
  operationLogDetailButtonLabel,
  operationLogModuleOptions,
  operationLogObjectInfo,
  operationLogReasonLabel,
  operationLogResultLabel,
  operationLogTargetSection,
  operationLogToggleDirectionLabel,
  paginateOperationLogTargets,
  summarizeOperationLogChangedFields,
} from '../operation-log-labels'
import { makeOperationLogDetail, makeOperationLogSummary } from './fixtures'

const HAS_HAN = /[\u4e00-\u9fff]/

describe('operation log Chinese labels', () => {
  it('labels every closed module, result and reason code in Chinese without raw codes', () => {
    expect(OPERATION_LOG_MODULE_LABELS).toEqual({
      auth: '系统',
      domains: '域名',
      sites: '站点',
      accounts: '账号',
    })
    expect(OPERATION_LOG_RESULT_LABELS).toEqual({
      success: '成功',
      failure: '失败',
      partial: '部分完成',
    })
    for (const code of OPERATION_LOG_REASON_CODES) {
      const label = operationLogReasonLabel(code) ?? ''
      expect(label.length).toBeGreaterThan(0)
      expect(label).toMatch(HAS_HAN)
      expect(label).not.toContain('_')
      expect(label).not.toBe(code)
    }
    for (const result of OPERATION_LOG_RESULTS) {
      expect(operationLogResultLabel(result)).toBe(OPERATION_LOG_RESULT_LABELS[result])
    }
    expect(operationLogResultLabel('partial')).toBe('部分完成')
  })

  it('offers the four modules and only actions compatible with the chosen module', () => {
    expect(operationLogModuleOptions()).toEqual([
      { value: 'auth', label: '系统' },
      { value: 'domains', label: '域名' },
      { value: 'sites', label: '站点' },
      { value: 'accounts', label: '账号' },
    ])

    const allGeneric = operationLogActionOptions(null)
    expect(allGeneric.map((option) => option.value)).toEqual([...OPERATION_LOG_ACTIONS])
    for (const option of allGeneric) expect(option.label).toMatch(HAS_HAN)

    for (const module of OPERATION_LOG_MODULES) {
      const options = operationLogActionOptions(module)
      expect(options.map((option) => option.value)).toEqual([
        ...OPERATION_LOG_ACTIONS_BY_MODULE[module],
      ])
      for (const option of options) {
        expect(option.label).toMatch(HAS_HAN)
        expect(option.label).not.toContain('_')
        expect(option.label).toBe(operationLogActionTypeLabel(module, option.value))
      }
    }
  })

  it('gives specific Chinese labels for actions and a neutral label for legacy toggles', () => {
    expect(
      operationLogActionLabel(
        makeOperationLogSummary({ module: 'domains', action: 'update', changed_fields: ['name'] }),
      ),
    ).toBe('编辑域名')
    expect(
      operationLogActionLabel(makeOperationLogSummary({ module: 'sites', action: 'set_accounts' })),
    ).toBe('修改站点账号')
    expect(
      operationLogActionLabel(
        makeOperationLogSummary({ module: 'auth', action: 'login', changed_fields: null }),
      ),
    ).toBe('登录')
    expect(
      operationLogActionLabel(
        makeOperationLogSummary({ module: 'accounts', action: 'delete', changed_fields: null }),
      ),
    ).toBe('删除账号')

    const enabled = makeOperationLogSummary({
      module: 'sites',
      action: 'toggle_active',
      changed_fields: ['is_active', 'is_active:enabled'],
    })
    const disabled = makeOperationLogSummary({
      module: 'sites',
      action: 'toggle_active',
      changed_fields: ['is_active', 'is_active:disabled'],
    })
    const legacy = makeOperationLogSummary({
      module: 'sites',
      action: 'toggle_active',
      changed_fields: ['is_active'],
    })
    expect(operationLogActionLabel(enabled)).toBe('启用站点')
    expect(operationLogActionLabel(disabled)).toBe('停用站点')
    expect(operationLogActionLabel(legacy)).toBe('切换站点启用状态')
    expect(operationLogActionLabel(legacy)).not.toBe('启用站点')
    expect(operationLogActionLabel(legacy)).not.toBe('停用站点')

    expect(
      operationLogActionLabel(
        makeOperationLogSummary({
          module: 'accounts',
          action: 'toggle_active',
          changed_fields: ['is_active', 'is_active:disabled'],
        }),
      ),
    ).toBe('停用账号')
    expect(
      operationLogActionLabel(
        makeOperationLogSummary({
          module: 'accounts',
          action: 'toggle_active',
          changed_fields: ['is_active'],
        }),
      ),
    ).toBe('切换账号启用状态')
  })

  it('maps every whitelisted changed field to a Chinese label and hides raw markers', () => {
    const labelsFor = (
      module: 'auth' | 'domains' | 'sites' | 'accounts',
      changed_fields: string[],
    ) => {
      const summary = summarizeOperationLogChangedFields(
        makeOperationLogSummary({ module, action: 'update', changed_fields }),
      )
      return summary?.kind === 'fields' ? summary.labels : []
    }
    for (const module of ['domains', 'sites', 'accounts'] as const) {
      for (const field of OPERATION_LOG_CHANGED_FIELDS[module]) {
        const labels = labelsFor(module, [field])
        expect(labels, `${module}.${field}`).toHaveLength(1)
        const [label] = labels
        expect(label, `${module}.${field}`).toMatch(HAS_HAN)
        expect(label, `${module}.${field}`).not.toBe(field)
        expect(label, `${module}.${field}`).not.toContain('_')
        expect(label, `${module}.${field}`).not.toContain(':')
      }
    }
    expect(labelsFor('domains', ['name', 'notes', 'registrar_site_id'])).toEqual([
      '域名名称',
      '备注',
      '注册商站点',
    ])
    expect(labelsFor('accounts', ['email', 'site_ids', 'password_location'])).toEqual([
      '绑定邮箱',
      '关联站点',
      '密码库位置',
    ])
    expect(labelsFor('sites', ['url', 'is_active:enabled', 'unknown_field', 'is_active'])).toEqual([
      '网址',
      '启用状态',
    ])
    expect(labelsFor('auth', ['anything'])).toEqual([])
    expect(labelsFor('sites', ['is_active:enabled'])).toEqual([])
    expect(labelsFor('sites', ['is_active:disabled'])).toEqual([])
    expect(labelsFor('sites', ['is_active'])).toEqual(['启用状态'])
  })

  it('summarizes toggles by direction and other edits as Chinese field labels', () => {
    expect(
      summarizeOperationLogChangedFields(
        makeOperationLogSummary({
          module: 'sites',
          action: 'toggle_active',
          changed_fields: ['is_active', 'is_active:enabled'],
        }),
      ),
    ).toEqual({ kind: 'toggle', direction: 'enabled' })
    expect(
      summarizeOperationLogChangedFields(
        makeOperationLogSummary({
          module: 'accounts',
          action: 'toggle_active',
          changed_fields: ['is_active', 'is_active:disabled'],
        }),
      ),
    ).toEqual({ kind: 'toggle', direction: 'disabled' })
    expect(
      summarizeOperationLogChangedFields(
        makeOperationLogSummary({
          module: 'sites',
          action: 'toggle_active',
          changed_fields: ['is_active'],
        }),
      ),
    ).toEqual({ kind: 'toggle', direction: 'unknown' })

    expect(
      summarizeOperationLogChangedFields(
        makeOperationLogSummary({
          module: 'sites',
          action: 'toggle_active',
          changed_fields: ['is_active:enabled', 'is_active:disabled'],
        }),
      ),
    ).toEqual({ kind: 'toggle', direction: 'unknown' })
    expect(
      summarizeOperationLogChangedFields(
        makeOperationLogSummary({
          module: 'sites',
          action: 'toggle_active',
          changed_fields: null,
        }),
      ),
    ).toBeNull()
    expect(operationLogToggleDirectionLabel('enabled')).toBe('启用')
    expect(operationLogToggleDirectionLabel('disabled')).toBe('停用')
    expect(operationLogToggleDirectionLabel('unknown')).toBe('切换启用状态（方向未知）')

    expect(
      summarizeOperationLogChangedFields(
        makeOperationLogSummary({
          module: 'domains',
          action: 'update',
          changed_fields: ['name', 'notes'],
        }),
      ),
    ).toEqual({ kind: 'fields', labels: ['域名名称', '备注'] })
    expect(
      summarizeOperationLogChangedFields(
        makeOperationLogSummary({
          module: 'domains',
          action: 'update',
          changed_fields: ['unknown_field'],
        }),
      ),
    ).toBeNull()
    expect(
      summarizeOperationLogChangedFields(makeOperationLogSummary({ changed_fields: null })),
    ).toBeNull()
  })
})

describe('operation log object display', () => {
  it('shows the snapshot name and id for domains/sites, only the id for accounts and a placeholder for auth', () => {
    expect(
      operationLogObjectInfo(makeOperationLogSummary({ module: 'domains', action: 'update' })),
    ).toEqual({ primary: 'example.com', secondary: '#12', mono: false, muted: false })

    const accountInfo = operationLogObjectInfo(
      makeOperationLogSummary({
        module: 'accounts',
        action: 'update',
        object_id: 7,
        object_name: 'should-not-be-shown@example.com',
        changed_fields: ['email'],
      }),
    )
    expect(accountInfo).toEqual({ primary: '#7', secondary: null, mono: true, muted: false })
    expect(JSON.stringify(accountInfo)).not.toContain('should-not-be-shown')

    expect(
      operationLogObjectInfo(
        makeOperationLogSummary({
          module: 'auth',
          action: 'logout',
          object_id: null,
          object_name: null,
        }),
      ),
    ).toEqual({ primary: null, secondary: null, mono: false, muted: false })

    expect(
      operationLogObjectInfo(
        makeOperationLogSummary({
          module: 'domains',
          action: 'delete',
          object_id: 5,
          object_name: null,
          changed_fields: null,
        }),
      ),
    ).toEqual({ primary: '#5', secondary: null, mono: true, muted: false })
  })

  it('shows batch target counts when available and explicit unavailability otherwise', () => {
    expect(
      operationLogObjectInfo(
        makeOperationLogSummary({
          module: 'domains',
          action: 'batch_delete',
          object_id: null,
          object_name: null,
          changed_fields: null,
          target_count: 3,
        }),
      ),
    ).toEqual({ primary: '3 个域名', secondary: null, mono: false, muted: false })

    expect(
      operationLogObjectInfo(
        makeOperationLogSummary({
          module: 'sites',
          action: 'batch_delete',
          object_id: null,
          object_name: null,
          changed_fields: null,
          target_count: null,
        }),
      ),
    ).toEqual({ primary: '明细不可用', secondary: null, mono: false, muted: true })
  })

  it('keeps site account list names/counts without guessing when the target list is null', () => {
    const siteNamed = operationLogObjectInfo(
      makeOperationLogSummary({
        module: 'sites',
        action: 'set_accounts',
        object_id: 9,
        object_name: '主站',
        changed_fields: null,
        target_count: 5,
      }),
    )
    expect(siteNamed).toEqual({
      primary: '主站',
      secondary: '#9 · 5 个账号变更',
      mono: false,
      muted: false,
    })

    const partialWithoutTargets = operationLogObjectInfo(
      makeOperationLogSummary({
        module: 'sites',
        action: 'set_accounts',
        result: 'partial',
        reason_code: 'partial_completion',
        object_id: 9,
        object_name: '主站',
        changed_fields: null,
        target_count: null,
      }),
    )
    expect(partialWithoutTargets.primary).toBe('主站')
    expect(partialWithoutTargets.secondary).toBe('#9 · 明细不可用')

    const fallback = operationLogObjectInfo(
      makeOperationLogSummary({
        module: 'sites',
        action: 'set_accounts',
        result: 'failure',
        object_id: null,
        object_name: null,
        changed_fields: null,
        target_count: null,
      }),
    )
    expect(fallback).toEqual({
      primary: '明细不可用',
      secondary: null,
      mono: false,
      muted: true,
    })
  })

  it('marks account site_ids changes as unavailable when targets are null and ignores legacy rows without site_ids', () => {
    const changed = operationLogObjectInfo(
      makeOperationLogSummary({
        module: 'accounts',
        action: 'update',
        object_id: 7,
        object_name: null,
        changed_fields: ['site_ids'],
        target_count: 2,
      }),
    )
    expect(changed).toEqual({
      primary: '#7',
      secondary: '关联站点 2 项',
      mono: true,
      muted: false,
    })

    const noTargets = operationLogObjectInfo(
      makeOperationLogSummary({
        module: 'accounts',
        action: 'update',
        object_id: 7,
        object_name: null,
        changed_fields: ['site_ids'],
        target_count: null,
      }),
    )
    expect(noTargets).toEqual({
      primary: '#7',
      secondary: '关联站点明细不可用',
      mono: true,
      muted: false,
    })

    const legacy = operationLogObjectInfo(
      makeOperationLogSummary({
        module: 'accounts',
        action: 'update',
        object_id: 7,
        object_name: null,
        changed_fields: ['email'],
        target_count: null,
      }),
    )
    expect(legacy).toEqual({ primary: '#7', secondary: null, mono: true, muted: false })
  })

  it('builds descriptive accessible names for detail buttons', () => {
    expect(
      operationLogDetailButtonLabel(
        makeOperationLogSummary({
          module: 'auth',
          action: 'login',
          object_id: null,
          object_name: null,
        }),
      ),
    ).toBe('查看 登录 详情')
    expect(operationLogDetailButtonLabel(makeOperationLogSummary())).toBe(
      '查看 编辑域名 example.com 详情',
    )
    expect(
      operationLogDetailButtonLabel(
        makeOperationLogSummary({
          module: 'accounts',
          action: 'update',
          object_id: 7,
          object_name: null,
          changed_fields: ['site_ids'],
          target_count: null,
        }),
      ),
    ).toBe('查看 编辑账号 #7 详情')
    expect(
      operationLogDetailButtonLabel(
        makeOperationLogSummary({
          module: 'domains',
          action: 'batch_delete',
          object_id: null,
          object_name: null,
          changed_fields: null,
          target_count: 3,
        }),
      ),
    ).toBe('查看 批量删除域名 3 个域名 详情')
  })
})

describe('operation log target sections', () => {
  const batchTargets: OperationLogTarget[] = [
    { type: 'domain', id: 9, name: 'b.example.com' },
    { type: 'domain', id: 2, name: 'a.example.com' },
  ]

  it('keeps batch delete snapshot order and flags null targets as unavailable', () => {
    const base = makeOperationLogDetail({
      module: 'domains',
      action: 'batch_delete',
      object_id: null,
      object_name: null,
      changed_fields: null,
      target_count: 2,
      targets: batchTargets,
    })
    expect(operationLogTargetSection(base)).toEqual({
      kind: 'batch_delete',
      title: '批量删除目标',
      note: null,
      unavailable: false,
      targets: batchTargets,
    })
    expect(operationLogTargetSection({ ...base, targets: null, target_count: null })).toMatchObject(
      {
        kind: 'batch_delete',
        unavailable: true,
        targets: null,
      },
    )
  })

  it('distinguishes confirmed partial completion from unavailable partial details for set_accounts', () => {
    const targets: OperationLogTarget[] = [
      { type: 'account', id: 5, change: 'removed' },
      { type: 'account', id: 2, change: 'added' },
    ]
    const confirmed = makeOperationLogDetail({
      module: 'sites',
      action: 'set_accounts',
      result: 'partial',
      reason_code: 'partial_completion',
      object_id: 3,
      object_name: '博客',
      changed_fields: null,
      target_count: 2,
      targets,
    })
    expect(operationLogTargetSection(confirmed)).toEqual({
      kind: 'set_accounts',
      title: '账号名单变更',
      note: '部分完成，以下为已确认生效的变更。',
      unavailable: false,
      targets,
    })

    const missing = makeOperationLogDetail({
      ...confirmed,
      targets: null,
      target_count: null,
    })
    expect(operationLogTargetSection(missing)).toEqual({
      kind: 'set_accounts',
      title: '账号名单变更',
      note: '部分完成，具体变更明细不可用。',
      unavailable: true,
      targets: null,
    })

    const success = makeOperationLogDetail({
      ...confirmed,
      result: 'success',
      reason_code: null,
    })
    expect(operationLogTargetSection(success)?.note).toBeNull()
    expect(operationLogTargetSection({ ...success, targets: null })?.unavailable).toBe(true)
  })

  it('only shows account site targets when site_ids changed, treating null as unavailable', () => {
    const sites: OperationLogTarget[] = [
      { type: 'site', id: 8, change: 'removed' },
      { type: 'site', id: 4, change: 'added' },
    ]
    const base = makeOperationLogDetail({
      module: 'accounts',
      action: 'update',
      object_id: 7,
      object_name: null,
      changed_fields: ['site_ids'],
      target_count: 2,
      targets: sites,
    })
    expect(operationLogTargetSection(base)).toEqual({
      kind: 'account_sites',
      title: '关联站点变更',
      note: null,
      unavailable: false,
      targets: sites,
    })
    expect(operationLogTargetSection({ ...base, targets: null, target_count: null })).toEqual({
      kind: 'account_sites',
      title: '关联站点变更',
      note: null,
      unavailable: true,
      targets: null,
    })
    expect(
      operationLogTargetSection({
        ...base,
        changed_fields: ['email'],
        target_count: null,
        targets: null,
      }),
    ).toBeNull()
  })
})

describe('operation log target formatting and pagination', () => {
  it('preserves snapshot order and formats named and change targets', () => {
    const targets: OperationLogTarget[] = [
      { type: 'site', id: 9, name: '站点 B' },
      { type: 'site', id: 2, name: '站点 A' },
      { type: 'account', id: 7, change: 'added' },
      { type: 'account', id: 5, change: 'removed' },
      { type: 'site', id: 4, change: 'added' },
    ]
    const described = targets.map(describeOperationLogTarget)
    expect(described.map((entry) => entry.id)).toEqual([9, 2, 7, 5, 4])
    expect(described.map((entry) => entry.key)).toEqual([
      'site-9-name',
      'site-2-name',
      'account-7-added',
      'account-5-removed',
      'site-4-added',
    ])
    expect(described[0]).toMatchObject({
      typeLabel: '站点',
      name: '站点 B',
      change: null,
      changeLabel: null,
    })
    expect(described[2]).toMatchObject({
      typeLabel: '账号',
      name: null,
      change: 'added',
      changeLabel: '新增',
    })
    expect(described[3]).toMatchObject({
      typeLabel: '账号',
      name: null,
      change: 'removed',
      changeLabel: '移除',
    })
    expect(
      describeOperationLogTarget({ type: 'domain', id: 1, name: 'example.com' }),
    ).toMatchObject({ typeLabel: '域名', name: 'example.com', id: 1 })
  })

  it('paginates thousands of targets into 50-item pages without dropping or reordering any', () => {
    const targets: OperationLogTarget[] = Array.from({ length: 2003 }, (_, index) => ({
      type: 'account',
      id: index + 1,
      change: 'added',
    }))
    const first = paginateOperationLogTargets(targets, 1)
    expect(OPERATION_LOG_TARGET_PAGE_SIZE).toBe(50)
    expect(first).toMatchObject({
      page: 1,
      pageSize: 50,
      total: 2003,
      pageCount: 41,
      start: 1,
      end: 50,
    })
    expect(first.items).toHaveLength(50)
    expect(first.items[0]).toEqual(targets[0])
    expect(first.items[49]).toEqual(targets[49])

    const last = paginateOperationLogTargets(targets, 41)
    expect(last).toMatchObject({ page: 41, start: 2001, end: 2003 })
    expect(last.items.map((target) => target.id)).toEqual([2001, 2002, 2003])

    expect(paginateOperationLogTargets(targets, 0).page).toBe(1)
    expect(paginateOperationLogTargets(targets, 999).page).toBe(41)
    expect(paginateOperationLogTargets([], 1)).toMatchObject({
      items: [],
      page: 1,
      total: 0,
      pageCount: 1,
      start: 0,
      end: 0,
    })

    const collected = Array.from({ length: 41 }, (_, index) => index + 1).flatMap(
      (page) => paginateOperationLogTargets(targets, page).items,
    )
    expect(collected).toHaveLength(2003)
    expect(collected).toEqual(targets)
  })
})

describe('operation log client labels and versions', () => {
  it('labels all device types, browsers and operating systems without raw enum text', () => {
    for (const type of OPERATION_LOG_DEVICE_TYPES) {
      const label = formatOperationLogDeviceType(type) ?? ''
      expect(label).toMatch(HAS_HAN)
      expect(label).not.toBe(type)
    }
    expect(formatOperationLogDeviceType(null)).toBeNull()
    for (const browser of OPERATION_LOG_BROWSERS) {
      const label = formatOperationLogBrowser(browser, null) ?? ''
      expect(label.length).toBeGreaterThan(0)
      expect(label).not.toBe(browser)
    }
    for (const os of OPERATION_LOG_OPERATING_SYSTEMS) {
      const label = formatOperationLogOperatingSystem(os, null) ?? ''
      expect(label.length).toBeGreaterThan(0)
      expect(label).not.toBe(os)
    }
  })

  it('appends recognisable versions only when the type exists and the version is non-empty', () => {
    expect(formatOperationLogBrowser('chrome', '131.0.6778.86')).toBe('Chrome 131.0.6778.86')
    expect(formatOperationLogBrowser('edge', '')).toBe('Edge')
    expect(formatOperationLogBrowser('firefox', '   ')).toBe('Firefox')
    expect(formatOperationLogBrowser(null, '131.0.6778.86')).toBeNull()
    expect(formatOperationLogOperatingSystem('macos', '15.1')).toBe('macOS 15.1')
    expect(formatOperationLogOperatingSystem('android', '')).toBe('Android')
    expect(formatOperationLogOperatingSystem(null, '15.1')).toBeNull()
  })
})
