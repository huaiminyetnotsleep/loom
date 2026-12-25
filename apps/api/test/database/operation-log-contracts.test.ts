import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Database, SqlValue } from '@loom/database/domains'
import {
  OPERATION_LOG_TARGETS_MAX_BYTES,
  operationLogEventSchema,
  parseOperationLogChangedFields,
  parseOperationLogTargets,
  type OperationLogTarget,
} from '@loom/contracts/operation-logs'
import {
  createOperationLogService,
  OPERATION_LOG_RECORD_FAILURE_WARNING,
} from '../../src/modules/operation-logs/service.js'

const NOW = '2026-12-25T12:00:00.000Z'

const validEvent = {
  module: 'domains',
  action: 'update',
  result: 'success',
  object_id: 12,
  object_name: 'example.com',
  changed_fields: ['name'],
} as const

const parse = (event: unknown) => operationLogEventSchema.safeParse(event)
const isValid = (event: unknown) => parse(event).success

const domainBatch = (count: number): OperationLogTarget[] =>
  Array.from({ length: count }, (_, index) => ({
    type: 'domain' as const,
    id: index + 1,
    name: `d${index + 1}.example`,
  }))

const accountTargets = (
  count: number,
  change: 'added' | 'removed' = 'added',
  startId = 1,
): OperationLogTarget[] =>
  Array.from({ length: count }, (_, index) => ({
    type: 'account' as const,
    id: startId + index,
    change,
  }))

const siteAccountsSuccess = {
  module: 'sites',
  action: 'set_accounts',
  result: 'success',
  object_id: 2,
  object_name: 'shop.example',
  targets: [{ type: 'account', id: 3, change: 'added' }],
} as const

const siteAccountsPartial = {
  module: 'sites',
  action: 'set_accounts',
  result: 'partial',
  reason_code: 'partial_completion',
  object_id: 2,
  object_name: 'shop.example',
  targets: [{ type: 'account', id: 3, change: 'added' }],
} as const

describe('operation log event contract', () => {
  it('accepts closed events and normalizes nullable fields', () => {
    const result = parse({ module: 'auth', action: 'login', result: 'success' })
    expect(result.success).toBe(true)
    if (!result.success) return
    expect(result.data).toEqual({
      module: 'auth',
      action: 'login',
      result: 'success',
      reason_code: null,
      client_ip: null,
      device_type: null,
      browser: null,
      browser_version: null,
      os: null,
      os_version: null,
      object_id: null,
      object_name: null,
      changed_fields: null,
      targets: null,
    })
  })

  it('accepts normalized client info, dedupes changed field names and trims snapshots', () => {
    const result = parse({
      module: 'sites',
      action: 'update',
      result: 'success',
      client_ip: '2001:db8::1',
      device_type: 'mobile',
      browser: 'safari',
      browser_version: '17.4',
      os: 'ios',
      os_version: '17.4',
      object_id: 3,
      object_name: '  我的站点  ',
      changed_fields: ['name', 'notes', 'name'],
    })
    expect(result.success).toBe(true)
    if (!result.success) return
    expect(result.data.client_ip).toBe('2001:db8::1')
    expect(result.data.object_name).toBe('我的站点')
    expect(result.data.changed_fields).toEqual(['name', 'notes'])
    expect(result.data.targets).toBeNull()
    expect(result.data.reason_code).toBeNull()
  })

  it('accepts only valid IPs and normalized numeric versions', () => {
    expect(isValid({ ...validEvent, client_ip: '203.0.113.7' })).toBe(true)
    expect(isValid({ ...validEvent, client_ip: '2001:db8::1' })).toBe(true)
    for (const ip of ['', 'not-an-ip', '1.2.3.999', '203.0.113.7 ', 'Mozilla/5.0']) {
      expect(isValid({ ...validEvent, client_ip: ip })).toBe(false)
    }
    const emptyVersion = parse({
      ...validEvent,
      browser: 'chrome',
      browser_version: '',
      os: 'windows',
      os_version: '10',
    })
    expect(emptyVersion.success).toBe(true)
    if (emptyVersion.success) {
      expect(emptyVersion.data.browser_version).toBeNull()
      expect(emptyVersion.data.os_version).toBe('10')
    }
    expect(isValid({ ...validEvent, browser: 'chrome', browser_version: '131.0.6778.86' })).toBe(
      true,
    )
    expect(isValid({ ...validEvent, browser: 'chrome', browser_version: '131 beta' })).toBe(false)
    expect(isValid({ ...validEvent, browser: 'firefox', browser_version: '1.2.3.4.5' })).toBe(false)
    expect(isValid({ ...validEvent, browser_version: '131.0' })).toBe(false)
    expect(isValid({ ...validEvent, os_version: '15.1' })).toBe(false)
    expect(isValid({ ...validEvent, device_type: 'watch' })).toBe(false)
  })

  it('rejects unknown keys so secrets, raw UA, bodies and errors cannot enter storage', () => {
    for (const key of [
      'password',
      'token',
      'cookie',
      'raw_user_agent',
      'user_agent',
      'request_body',
      'notes',
      'error',
      'exception',
      'identifier',
      'email',
      'password_location',
    ]) {
      expect(isValid({ ...validEvent, [key]: 'secret-value' })).toBe(false)
    }
  })

  it('enforces the module/action matrix and auth object-free shape', () => {
    expect(isValid({ module: 'auth', action: 'login', result: 'success' })).toBe(true)
    expect(isValid({ module: 'auth', action: 'create', result: 'success' })).toBe(false)
    expect(isValid({ module: 'domains', action: 'login', result: 'success' })).toBe(false)
    expect(isValid({ module: 'accounts', action: 'batch_delete', result: 'success' })).toBe(false)
    expect(isValid({ module: 'domains', action: 'toggle_active', result: 'success' })).toBe(false)
    for (const field of [
      { object_id: 1 },
      { object_name: 'example.com' },
      { changed_fields: ['name'] },
      { targets: domainBatch(1) },
    ]) {
      expect(isValid({ module: 'auth', action: 'login', result: 'success', ...field })).toBe(false)
    }
  })

  it('enforces result and fixed reason-code policies, including partial only for set_accounts', () => {
    expect(isValid({ module: 'auth', action: 'login', result: 'success' })).toBe(true)
    expect(
      isValid({
        module: 'auth',
        action: 'login',
        result: 'success',
        reason_code: 'invalid_credentials',
      }),
    ).toBe(false)
    expect(isValid({ module: 'auth', action: 'login', result: 'failure' })).toBe(false)
    expect(
      isValid({
        module: 'auth',
        action: 'login',
        result: 'failure',
        reason_code: 'invalid_credentials',
      }),
    ).toBe(true)
    expect(
      isValid({ module: 'auth', action: 'login', result: 'failure', reason_code: 'locked_out' }),
    ).toBe(true)
    expect(
      isValid({
        module: 'auth',
        action: 'login',
        result: 'failure',
        reason_code: 'duplicate_name',
      }),
    ).toBe(false)
    expect(
      isValid({
        module: 'auth',
        action: 'setup',
        result: 'failure',
        reason_code: 'already_setup',
      }),
    ).toBe(true)
    expect(isValid({ module: 'auth', action: 'logout', result: 'success' })).toBe(true)
    expect(
      isValid({ module: 'auth', action: 'logout', result: 'failure', reason_code: 'not_found' }),
    ).toBe(false)
    expect(
      isValid({
        module: 'auth',
        action: 'login',
        result: 'partial',
        reason_code: 'internal_error',
      }),
    ).toBe(false)
    expect(isValid(siteAccountsPartial)).toBe(true)
    expect(isValid({ ...siteAccountsPartial, reason_code: 'invalid_input' })).toBe(false)
    expect(isValid({ ...siteAccountsPartial, result: 'failure' })).toBe(false)
    expect(
      isValid({
        module: 'domains',
        action: 'update',
        result: 'partial',
        reason_code: 'partial_completion',
        object_id: 1,
        object_name: 'example.com',
        changed_fields: ['name'],
      }),
    ).toBe(false)
  })

  it('requires object snapshots and known changed fields for single-object actions', () => {
    const create = {
      module: 'domains',
      action: 'create',
      result: 'success',
      object_id: 1,
      object_name: 'example.com',
      changed_fields: ['name', 'expires_on'],
    }
    expect(isValid(create)).toBe(true)
    expect(isValid({ ...create, object_id: undefined })).toBe(false)
    expect(isValid({ ...create, object_name: undefined })).toBe(false)
    expect(isValid({ ...create, changed_fields: undefined })).toBe(false)
    expect(isValid({ ...create, changed_fields: [] })).toBe(false)
    expect(isValid({ ...create, changed_fields: ['url'] })).toBe(false)
    expect(isValid({ ...create, changed_fields: ['password'] })).toBe(false)

    const update = { ...validEvent }
    expect(isValid({ ...update, changed_fields: ['notes', 'registrar_site_id'] })).toBe(true)
    expect(isValid({ ...update, changed_fields: ['url'] })).toBe(false)
    expect(isValid({ ...update, object_name: 'x'.repeat(254) })).toBe(false)
    expect(isValid({ ...update, object_name: 'login@example.com' })).toBe(false)
    expect(isValid({ ...update, object_name: 'NOT A DOMAIN' })).toBe(false)

    const siteUpdate = {
      module: 'sites',
      action: 'update',
      result: 'success',
      object_id: 1,
      object_name: 'x'.repeat(50),
      changed_fields: ['name'],
    }
    expect(isValid(siteUpdate)).toBe(true)
    expect(isValid({ ...siteUpdate, object_name: 'x'.repeat(51) })).toBe(false)

    const toggle = {
      module: 'sites',
      action: 'toggle_active',
      result: 'success',
      object_id: 1,
      object_name: 'site',
      changed_fields: ['is_active'],
    }
    // 旧记录可读；新记录可带受限方向标识（仅 toggle_active）。
    expect(isValid(toggle)).toBe(true)
    expect(isValid({ ...toggle, changed_fields: ['is_active', 'is_active:enabled'] })).toBe(true)
    expect(isValid({ ...toggle, changed_fields: ['is_active', 'is_active:disabled'] })).toBe(true)
    expect(
      isValid({
        module: 'accounts',
        action: 'toggle_active',
        result: 'success',
        object_id: 1,
        changed_fields: ['is_active', 'is_active:enabled'],
      }),
    ).toBe(true)
    expect(isValid({ ...toggle, changed_fields: ['name'] })).toBe(false)
    expect(isValid({ ...toggle, changed_fields: ['is_active', 'name'] })).toBe(false)
    expect(isValid({ ...toggle, changed_fields: ['is_active:enabled'] })).toBe(false)
    expect(
      isValid({
        ...toggle,
        changed_fields: ['is_active', 'is_active:enabled', 'is_active:disabled'],
      }),
    ).toBe(false)
    expect(isValid({ ...toggle, changed_fields: ['is_active:enabled', 'is_active'] })).toBe(false)
    expect(isValid({ ...toggle, changed_fields: ['is_active', 'is_active:unknown'] })).toBe(false)
    expect(
      isValid({
        module: 'sites',
        action: 'update',
        result: 'success',
        object_id: 1,
        object_name: 'site',
        changed_fields: ['is_active', 'is_active:enabled'],
      }),
    ).toBe(false)
    expect(
      isValid({
        module: 'sites',
        action: 'create',
        result: 'success',
        object_id: 1,
        object_name: 'site',
        changed_fields: ['name', 'url', 'is_active:disabled'],
      }),
    ).toBe(false)

    const remove = {
      module: 'domains',
      action: 'delete',
      result: 'success',
      object_id: 1,
      object_name: 'a.com',
    }
    expect(isValid(remove)).toBe(true)
    expect(isValid({ ...remove, changed_fields: ['name'] })).toBe(false)
    const failedDelete = {
      module: 'domains',
      action: 'delete',
      result: 'failure',
      reason_code: 'not_found',
    }
    expect(isValid(failedDelete)).toBe(true)
    expect(isValid({ ...failedDelete, changed_fields: ['name'] })).toBe(false)
    expect(isValid({ ...validEvent, targets: domainBatch(1) })).toBe(false)

    const accountCreate = {
      module: 'accounts',
      action: 'create',
      result: 'success',
      object_id: 1,
      changed_fields: ['identifier'],
    }
    expect(isValid(accountCreate)).toBe(true)
    expect(isValid({ ...accountCreate, object_name: 'login-name' })).toBe(false)
    const accountUpdateEvent = {
      module: 'accounts',
      action: 'update',
      result: 'success',
      object_id: 1,
      changed_fields: ['name', 'email', 'password_location', 'notes'],
    }
    expect(isValid(accountUpdateEvent)).toBe(true)
    expect(isValid({ ...accountUpdateEvent, changed_fields: ['password'] })).toBe(false)
  })

  it('validates batch delete snapshots: limits, types, uniqueness and required failure snapshots', () => {
    const batch = {
      module: 'domains',
      action: 'batch_delete',
      result: 'success',
      targets: domainBatch(2),
    }
    expect(isValid(batch)).toBe(true)
    expect(isValid({ ...batch, targets: undefined })).toBe(false)
    expect(isValid({ ...batch, targets: [] })).toBe(false)
    expect(isValid({ ...batch, targets: [{ type: 'site', id: 1, name: 'site' }] })).toBe(false)
    expect(isValid({ ...batch, targets: [{ type: 'domain', id: 1, name: 'not a domain' }] })).toBe(
      false,
    )
    expect(
      isValid({
        ...batch,
        targets: [
          { type: 'domain', id: 1, name: 'a.com' },
          { type: 'domain', id: 1, name: 'b.com' },
        ],
      }),
    ).toBe(false)
    expect(isValid({ ...batch, targets: [{ type: 'account', id: 1 }] })).toBe(false)
    expect(isValid({ ...batch, targets: domainBatch(1000) })).toBe(true)
    expect(isValid({ ...batch, targets: domainBatch(1001) })).toBe(false)
    expect(isValid({ ...batch, object_id: 1 })).toBe(false)
    expect(isValid({ ...batch, changed_fields: ['name'] })).toBe(false)

    const conflict = {
      module: 'sites',
      action: 'batch_delete',
      result: 'failure',
      reason_code: 'batch_conflict',
    }
    expect(isValid(conflict)).toBe(false)
    expect(isValid({ ...conflict, targets: [{ type: 'site', id: 1, name: 'site' }] })).toBe(true)
    const invalid = {
      module: 'domains',
      action: 'batch_delete',
      result: 'failure',
      reason_code: 'invalid_input',
    }
    expect(isValid(invalid)).toBe(true)
    expect(
      isValid({
        module: 'sites',
        action: 'batch_delete',
        result: 'failure',
        reason_code: 'batch_too_large',
      }),
    ).toBe(false)
    expect(
      isValid({
        module: 'sites',
        action: 'batch_delete',
        result: 'failure',
        reason_code: 'batch_too_large',
        targets: [{ type: 'site', id: 1, name: 'site' }],
      }),
    ).toBe(true)
    expect(
      isValid({
        module: 'domains',
        action: 'batch_delete',
        result: 'failure',
        reason_code: 'batch_too_large',
        targets: domainBatch(1),
      }),
    ).toBe(false)
  })

  it('validates account roster events and their account-only target shape', () => {
    expect(isValid(siteAccountsSuccess)).toBe(true)
    expect(isValid({ ...siteAccountsSuccess, targets: undefined })).toBe(false)
    expect(isValid({ ...siteAccountsSuccess, targets: null })).toBe(false)
    expect(isValid({ ...siteAccountsSuccess, targets: [] })).toBe(false)
    expect(isValid({ ...siteAccountsSuccess, object_id: undefined })).toBe(false)
    expect(isValid({ ...siteAccountsSuccess, object_name: undefined })).toBe(false)
    expect(isValid({ ...siteAccountsSuccess, changed_fields: ['name'] })).toBe(false)
    expect(isValid({ ...siteAccountsSuccess, object_name: 'x'.repeat(51) })).toBe(false)
    expect(
      isValid({ ...siteAccountsSuccess, targets: [{ type: 'site', id: 1, name: 'site' }] }),
    ).toBe(false)
    expect(isValid({ ...siteAccountsSuccess, targets: [{ type: 'account', id: 3 }] })).toBe(false)
    expect(
      isValid({
        ...siteAccountsSuccess,
        targets: [
          { type: 'account', id: 3, change: 'added' },
          { type: 'account', id: 3, change: 'removed' },
        ],
      }),
    ).toBe(false)
    expect(
      isValid({
        ...siteAccountsSuccess,
        targets: [{ type: 'account', id: 3, change: 'added', name: 'login-name' }],
      }),
    ).toBe(false)
    expect(
      isValid({
        ...siteAccountsSuccess,
        targets: [{ type: 'account', id: 3, change: 'removed' }],
      }),
    ).toBe(true)

    expect(isValid(siteAccountsPartial)).toBe(true)
    expect(isValid({ ...siteAccountsPartial, targets: [] })).toBe(false)
    expect(isValid({ ...siteAccountsPartial, targets: null })).toBe(true)
    expect(isValid({ ...siteAccountsPartial, targets: undefined })).toBe(true)
    expect(isValid({ ...siteAccountsPartial, object_id: undefined })).toBe(false)
    expect(isValid({ ...siteAccountsPartial, object_name: undefined })).toBe(false)
    expect(isValid({ ...siteAccountsPartial, reason_code: undefined })).toBe(false)
    expect(isValid({ ...siteAccountsPartial, reason_code: 'internal_error' })).toBe(true)
    expect(isValid({ ...siteAccountsPartial, result: 'failure' })).toBe(false)

    expect(
      isValid({
        module: 'sites',
        action: 'set_accounts',
        result: 'failure',
        reason_code: 'invalid_id',
      }),
    ).toBe(true)
    expect(
      isValid({
        module: 'sites',
        action: 'set_accounts',
        result: 'failure',
        reason_code: 'invalid_input',
        targets: [],
      }),
    ).toBe(false)
    expect(
      isValid({
        module: 'sites',
        action: 'set_accounts',
        result: 'failure',
        reason_code: 'invalid_input',
        targets: [{ type: 'account', id: 3, change: 'added' }],
      }),
    ).toBe(true)
    expect(
      isValid({
        module: 'sites',
        action: 'set_accounts',
        result: 'failure',
        reason_code: 'partial_completion',
        targets: [{ type: 'account', id: 3, change: 'added' }],
      }),
    ).toBe(false)
  })

  it('validates account site-association targets and their restricted placement', () => {
    const accountSiteUpdate = {
      module: 'accounts',
      action: 'update',
      result: 'success',
      object_id: 1,
      changed_fields: ['site_ids'],
      targets: [
        { type: 'site', id: 2, change: 'removed' },
        { type: 'site', id: 3, change: 'added' },
      ],
    }
    expect(isValid(accountSiteUpdate)).toBe(true)
    expect(isValid({ ...accountSiteUpdate, changed_fields: ['name', 'site_ids'] })).toBe(true)
    expect(parseOperationLogTargets(JSON.stringify(accountSiteUpdate.targets))).toEqual(
      accountSiteUpdate.targets,
    )

    // 必须随 site_ids 变更出现、非空、唯一且严格只有编号与方向。
    expect(isValid({ ...accountSiteUpdate, changed_fields: ['name'] })).toBe(false)
    expect(isValid({ ...accountSiteUpdate, targets: [] })).toBe(false)
    expect(
      isValid({ ...accountSiteUpdate, targets: [{ type: 'site', id: 2, name: 'site' }] }),
    ).toBe(false)
    expect(
      isValid({
        ...accountSiteUpdate,
        targets: [{ type: 'site', id: 2, change: 'added', name: 'site' }],
      }),
    ).toBe(false)
    expect(
      isValid({
        ...accountSiteUpdate,
        targets: [{ type: 'site', id: 2, change: 'added', identifier: 'login' }],
      }),
    ).toBe(false)
    expect(
      isValid({ ...accountSiteUpdate, targets: [{ type: 'site', id: 2, change: 'moved' }] }),
    ).toBe(false)
    expect(
      isValid({ ...accountSiteUpdate, targets: [{ type: 'account', id: 2, change: 'added' }] }),
    ).toBe(false)
    expect(
      isValid({
        ...accountSiteUpdate,
        targets: [{ type: 'domain', id: 2, name: 'example.com' }],
      }),
    ).toBe(false)
    expect(
      isValid({
        ...accountSiteUpdate,
        targets: [
          { type: 'site', id: 2, change: 'added' },
          { type: 'site', id: 2, change: 'removed' },
        ],
      }),
    ).toBe(false)

    // 失败、其它动作或其它模块不得携带这类目标。
    expect(
      isValid({
        ...accountSiteUpdate,
        result: 'failure',
        reason_code: 'invalid_input',
      }),
    ).toBe(false)
    expect(
      isValid({
        ...accountSiteUpdate,
        action: 'create',
        changed_fields: ['site_ids'],
      }),
    ).toBe(false)
    expect(
      isValid({
        ...accountSiteUpdate,
        action: 'toggle_active',
        changed_fields: ['is_active'],
      }),
    ).toBe(false)
    expect(
      isValid({
        module: 'sites',
        action: 'update',
        result: 'success',
        object_id: 1,
        object_name: 'site',
        changed_fields: ['name'],
        targets: [{ type: 'site', id: 2, change: 'added' }],
      }),
    ).toBe(false)

    // 批量删除只接受带名称快照的同类型目标，拒绝站点增减目标。
    const siteBatch = {
      module: 'sites',
      action: 'batch_delete',
      result: 'success',
      targets: [{ type: 'site', id: 1, name: 'site' }],
    }
    expect(isValid(siteBatch)).toBe(true)
    expect(isValid({ ...siteBatch, targets: [{ type: 'site', id: 1, change: 'removed' }] })).toBe(
      false,
    )
    expect(
      isValid({
        ...siteBatch,
        targets: [{ type: 'site', id: 1, name: 'site', change: 'removed' }],
      }),
    ).toBe(false)
  })

  it('keeps batch delete at 1000 targets while bounding roster changes by storable bytes', () => {
    const batch = {
      module: 'domains',
      action: 'batch_delete',
      result: 'success',
      targets: domainBatch(1000),
    }
    expect(isValid(batch)).toBe(true)
    expect(isValid({ ...batch, targets: domainBatch(1001) })).toBe(false)

    const replaced = [...accountTargets(1000, 'removed', 1), ...accountTargets(1000, 'added', 1001)]
    expect(isValid({ ...siteAccountsSuccess, targets: replaced })).toBe(true)
    expect(parseOperationLogTargets(JSON.stringify(replaced))).toEqual(replaced)

    const larger = [...accountTargets(1500, 'removed', 1), ...accountTargets(1500, 'added', 1501)]
    expect(isValid({ ...siteAccountsSuccess, targets: larger })).toBe(true)

    const tooLarge = accountTargets(25000, 'added', 1)
    expect(JSON.stringify(tooLarge).length).toBeGreaterThan(OPERATION_LOG_TARGETS_MAX_BYTES)
    expect(isValid({ ...siteAccountsSuccess, targets: tooLarge })).toBe(false)
    expect(() => parseOperationLogTargets(JSON.stringify(tooLarge))).toThrow()
    expect(() =>
      parseOperationLogTargets(
        JSON.stringify([
          { type: 'account', id: 1, change: 'added' },
          { type: 'account', id: 1, change: 'removed' },
        ]),
      ),
    ).toThrow()
  })

  it('rejects extra fields in target snapshots and malformed stored JSON helpers', () => {
    expect(
      isValid({
        module: 'domains',
        action: 'batch_delete',
        result: 'success',
        targets: [{ type: 'domain', id: 1, name: 'a.com', email: 'x@example.com' }],
      }),
    ).toBe(false)
    expect(
      isValid({
        ...siteAccountsPartial,
        targets: [{ type: 'account', id: 3, change: 'added', identifier: 'login' }],
      }),
    ).toBe(false)
    expect(
      isValid({
        ...validEvent,
        targets: [{ type: 'domain', id: Number.MAX_SAFE_INTEGER + 1, name: 'a.com' }],
      }),
    ).toBe(false)

    expect(parseOperationLogTargets(JSON.stringify(domainBatch(1)))).toEqual(domainBatch(1))
    const siteChanges = [
      { type: 'site', id: 2, change: 'removed' },
      { type: 'site', id: 3, change: 'added' },
    ]
    expect(parseOperationLogTargets(JSON.stringify(siteChanges))).toEqual(siteChanges)
    for (const raw of [
      'not-json',
      '[]',
      '{}',
      '[{"type":"domain","id":1}]',
      '[{"type":"account","id":1}]',
      '[{"type":"account","id":1,"change":"added"},{"type":"account","id":1,"change":"removed"}]',
      '[{"type":"site","id":1}]',
      '[{"type":"site","id":1,"name":"site","change":"added"}]',
      '[{"type":"site","id":1,"change":"added"},{"type":"site","id":1,"change":"removed"}]',
    ]) {
      expect(() => parseOperationLogTargets(raw)).toThrow()
    }
    expect(parseOperationLogChangedFields('domains', JSON.stringify(['name', 'notes']))).toEqual([
      'name',
      'notes',
    ])
    for (const module of ['sites', 'accounts'] as const) {
      expect(
        parseOperationLogChangedFields(module, JSON.stringify(['is_active', 'is_active:enabled'])),
      ).toEqual(['is_active', 'is_active:enabled'])
      expect(parseOperationLogChangedFields(module, JSON.stringify(['is_active']))).toEqual([
        'is_active',
      ])
    }
    for (const [module, raw] of [
      ['domains', JSON.stringify(['url'])],
      ['sites', JSON.stringify(['expires_on'])],
      ['accounts', JSON.stringify(['password'])],
      ['auth', JSON.stringify(['name'])],
      ['domains', '[]'],
      ['domains', 'not-json'],
      ['sites', JSON.stringify(['name', 1])],
      ['domains', JSON.stringify(['is_active:enabled'])],
      ['auth', JSON.stringify(['is_active:enabled'])],
      ['sites', JSON.stringify(['is_active:enabled'])],
      ['sites', JSON.stringify(['is_active', 'is_active:enabled', 'is_active:disabled'])],
      ['accounts', JSON.stringify(['is_active:enabled', 'is_active'])],
      ['sites', JSON.stringify(['name', 'is_active:enabled'])],
    ] as const) {
      expect(() => parseOperationLogChangedFields(module, raw)).toThrow()
    }
  })
})

describe('operation log safe write entry', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('writes validated events with server time and normalized JSON columns', async () => {
    const calls: Array<{ sql: string; parameters: SqlValue[] }> = []
    const db: Database = {
      async run(sql, parameters = []) {
        calls.push({ sql, parameters })
        return { lastRowId: 7, changes: 1 }
      },
      async all<T>() {
        return [] as T[]
      },
    }
    const service = createOperationLogService(db, { now: () => new Date(NOW) })
    const ok = await service.record({
      module: 'sites',
      action: 'update',
      result: 'success',
      object_id: 2,
      object_name: 'site',
      changed_fields: ['name'],
      targets: null,
    })
    expect(ok).toBe(true)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.parameters[0]).toBe(NOW)
    expect(calls[0]?.parameters[13]).toBe('["name"]')
    expect(calls[0]?.parameters[14]).toBeNull()
  })

  it('writes full 2000-item roster changes and rejects over-limit payloads before storage', async () => {
    const calls: Array<{ sql: string; parameters: SqlValue[] }> = []
    const db: Database = {
      async run(sql, parameters = []) {
        calls.push({ sql, parameters })
        return { lastRowId: 8, changes: 1 }
      },
      async all<T>() {
        return [] as T[]
      },
    }
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const service = createOperationLogService(db, { now: () => new Date(NOW) })
    const replaced = [...accountTargets(1000, 'removed', 1), ...accountTargets(1000, 'added', 1001)]
    await expect(service.record({ ...siteAccountsSuccess, targets: replaced })).resolves.toBe(true)
    expect(calls).toHaveLength(1)
    const stored = calls[0]?.parameters[14]
    expect(typeof stored).toBe('string')
    if (typeof stored !== 'string') throw new Error('targets were not serialized')
    expect(JSON.parse(stored)).toEqual(replaced)
    expect(JSON.parse(stored)).toHaveLength(2000)

    const tooLarge = accountTargets(25000, 'added', 1)
    await expect(service.record({ ...siteAccountsSuccess, targets: tooLarge })).resolves.toBe(false)
    expect(calls).toHaveLength(1)
    expect(consoleWarn).toHaveBeenCalledTimes(1)
    expect(consoleWarn).toHaveBeenCalledWith(OPERATION_LOG_RECORD_FAILURE_WARNING)
  })

  it('returns false, warns fixedly and does not call the database when validation fails', async () => {
    const calls: number[] = []
    const db: Database = {
      async run() {
        calls.push(1)
        return { lastRowId: null, changes: 0 }
      },
      async all<T>() {
        return [] as T[]
      },
    }
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const service = createOperationLogService(db, { now: () => new Date(NOW) })
    const ok = await service.record({
      module: 'domains',
      action: 'update',
      result: 'success',
      object_id: 1,
      object_name: 'example.com',
      changed_fields: ['password'],
    })
    expect(ok).toBe(false)
    expect(calls).toHaveLength(0)
    expect(consoleWarn).toHaveBeenCalledTimes(1)
    expect(consoleWarn).toHaveBeenCalledWith(OPERATION_LOG_RECORD_FAILURE_WARNING)
  })

  it('warns once with a fixed message and returns false on storage, clock or empty-change failures without leaking data', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const secrets = [
      'super-secret-password',
      'secret@example.com',
      'secret-note-value',
      'supersecret',
      'token=abc123',
      'clock failure secret',
    ]
    const expectFixedWarn = () => {
      expect(consoleWarn).toHaveBeenCalledTimes(1)
      expect(consoleWarn).toHaveBeenCalledWith(OPERATION_LOG_RECORD_FAILURE_WARNING)
      const output = JSON.stringify(consoleWarn.mock.calls)
      for (const secret of secrets) expect(output).not.toContain(secret)
      expect(consoleError).not.toHaveBeenCalled()
    }

    const unusedDb: Database = {
      async run() {
        throw new Error('database must not be called')
      },
      async all<T>() {
        return [] as T[]
      },
    }
    const validationService = createOperationLogService(unusedDb, { now: () => new Date(NOW) })
    await expect(
      validationService.record({
        module: 'accounts',
        action: 'update',
        result: 'success',
        object_id: 1,
        changed_fields: ['password'],
        password: 'super-secret-password',
        email: 'secret@example.com',
        notes: 'secret-note-value',
      }),
    ).resolves.toBe(false)
    expectFixedWarn()

    consoleWarn.mockClear()
    await expect(validationService.record({ ...siteAccountsSuccess, targets: [] })).resolves.toBe(
      false,
    )
    expectFixedWarn()

    consoleWarn.mockClear()
    const failingDb: Database = {
      async run() {
        throw new Error('SQLITE_IOERR password=supersecret token=abc123')
      },
      async all<T>() {
        return [] as T[]
      },
    }
    const service = createOperationLogService(failingDb, { now: () => new Date(NOW) })
    await expect(service.record(validEvent)).resolves.toBe(false)
    expectFixedWarn()

    consoleWarn.mockClear()
    const throwingClock = createOperationLogService(unusedDb, {
      now: () => {
        throw new Error('clock failure secret')
      },
    })
    await expect(throwingClock.record(validEvent)).resolves.toBe(false)
    expectFixedWarn()

    consoleWarn.mockClear()
    consoleWarn.mockImplementation(() => {
      throw new Error('warn output failed')
    })
    await expect(service.record(validEvent)).resolves.toBe(false)
  })
})
