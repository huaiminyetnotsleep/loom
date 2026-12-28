import { z } from 'zod'
import { DOMAIN_NAME_MAX_LENGTH, DOMAIN_NAME_PATTERN } from './domains.js'
import { SITE_NAME_MAX_LENGTH } from './sites.js'
import {
  addLocalDays,
  isValidCalendarDate,
  parseLegacyOffsetTimeZone,
  parseTimeZoneSetting,
  type EffectiveTimeZone,
} from './time-zone.js'

/**
 * 操作日志共享契约：封闭的模块、动作、结果、原因码与目标结构，写入事件的
 * 安全校验，读取列表参数，以及响应 DTO。服务端与前端共用同一份定义。
 */

export const OPERATION_LOG_MODULES = ['auth', 'domains', 'sites', 'accounts'] as const
export type OperationLogModule = (typeof OPERATION_LOG_MODULES)[number]

export const OPERATION_LOG_ACTIONS = [
  'setup',
  'login',
  'logout',
  'create',
  'update',
  'delete',
  'toggle_active',
  'batch_delete',
  'set_accounts',
] as const
export type OperationLogAction = (typeof OPERATION_LOG_ACTIONS)[number]

/** 每个模块允许的动作（封闭矩阵）。 */
export const OPERATION_LOG_ACTIONS_BY_MODULE = {
  auth: ['setup', 'login', 'logout'],
  domains: ['create', 'update', 'delete', 'batch_delete'],
  sites: ['create', 'update', 'delete', 'toggle_active', 'batch_delete', 'set_accounts'],
  accounts: ['create', 'update', 'delete', 'toggle_active'],
} as const satisfies Record<OperationLogModule, readonly OperationLogAction[]>

export const OPERATION_LOG_RESULTS = ['success', 'failure', 'partial'] as const
export type OperationLogResult = (typeof OPERATION_LOG_RESULTS)[number]

export const OPERATION_LOG_REASON_CODES = [
  'invalid_input',
  'invalid_id',
  'not_found',
  'duplicate_name',
  'batch_conflict',
  'batch_too_large',
  'already_setup',
  'invalid_setup_token',
  'setup_token_unconfigured',
  'not_setup',
  'locked_out',
  'invalid_credentials',
  'partial_completion',
  'internal_error',
] as const
export type OperationLogReasonCode = (typeof OPERATION_LOG_REASON_CODES)[number]

export const OPERATION_LOG_DEVICE_TYPES = ['desktop', 'mobile', 'tablet', 'bot', 'other'] as const
export type OperationLogDeviceType = (typeof OPERATION_LOG_DEVICE_TYPES)[number]

export const OPERATION_LOG_BROWSERS = [
  'chrome',
  'edge',
  'firefox',
  'safari',
  'opera',
  'samsung',
  'other',
] as const
export type OperationLogBrowser = (typeof OPERATION_LOG_BROWSERS)[number]

export const OPERATION_LOG_OPERATING_SYSTEMS = [
  'windows',
  'macos',
  'linux',
  'ios',
  'android',
  'chromeos',
  'other',
] as const
export type OperationLogOperatingSystem = (typeof OPERATION_LOG_OPERATING_SYSTEMS)[number]

/**
 * 变更字段允许出现的字段名（只记字段名，绝不记录字段值）。
 * 与各模块请求契约的字段名保持一致；账号同样只允许这些列名本身。
 */
export const OPERATION_LOG_CHANGED_FIELDS = {
  auth: [],
  domains: [
    'name',
    'expires_on',
    'notes',
    'tags',
    'registered_on',
    'registrar_site_id',
    'registrar_account_id',
    'dns_site_id',
    'dns_account_id',
    'is_free',
    'purchase_amount',
    'purchase_currency',
    'renewal_amount',
    'renewal_currency',
  ],
  sites: ['name', 'url', 'category', 'icon_url', 'notes', 'is_active'],
  accounts: [
    'name',
    'identifier',
    'email',
    'tags',
    'site_ids',
    'password_location',
    'notes',
    'is_active',
  ],
} as const satisfies Record<OperationLogModule, readonly string[]>

/**
 * 仅启停（toggle_active）成功事件可用的方向标识：追加在 is_active 之后，
 * 用来区分启用与停用；不是字段值存储通道。旧记录可以只有 ['is_active']，
 * 缺方向时不得根据当前实体状态推断。
 */
export const OPERATION_LOG_TOGGLE_DIRECTIONS = ['is_active:enabled', 'is_active:disabled'] as const
export type OperationLogToggleDirection = (typeof OPERATION_LOG_TOGGLE_DIRECTIONS)[number]

/**
 * 批量删除单条事件最多携带的目标数（1–1000，与批量删除业务上限一致）。
 * 站点账号名单的实际增减不套用该数量上限，改按下面的可存储有效载荷字节边界约束。
 */
export const OPERATION_LOG_TARGETS_MAX = 1000

/**
 * targets 列 JSON 文本的 UTF-8 字节上限（1,000,000 字节）。
 * 为 D1 单行 / 字符串 2,000,000 字节上限留出余量；写入校验与读取解析共用，
 * 超出即拒绝，不截断也不拆成多条事件。
 */
export const OPERATION_LOG_TARGETS_MAX_BYTES = 1_000_000

const utf8ByteLength = (value: string) => new TextEncoder().encode(value).length

const targetIdSchema = z
  .number()
  .int('目标编号必须是整数')
  .positive('目标编号必须是正整数')
  .refine(Number.isSafeInteger, '目标编号超出范围')

const targetNameSchema = (maxLength: number, label: string) =>
  z.string().trim().min(1, `${label}不能为空`).max(maxLength, `${label}最多 ${maxLength} 个字符`)

const domainNameSnapshotSchema = targetNameSchema(DOMAIN_NAME_MAX_LENGTH, '域名快照').regex(
  DOMAIN_NAME_PATTERN,
  '域名快照格式无效',
)

const targetChangeSchema = z.enum(['added', 'removed'], '目标变化只接受 added 或 removed')

/**
 * 目标快照的封闭联合：
 * - 批量删除：域名 / 站点带编号与当时名称（`domain` / `site` + `name`）；
 * - 站点账号名单：账号编号 + 增减方向（`account` + `change`，不保存登录名或名称）；
 * - 账号侧修改关联站点：站点编号 + 增减方向（`site` + `change`，不保存站点名称）。
 * 带 `name` 与带 `change` 的 `site` 目标互斥，未知键与混合键一律拒绝。
 */
export const operationLogTargetSchema = z.union([
  z
    .object({
      type: z.literal('domain'),
      id: targetIdSchema,
      name: domainNameSnapshotSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal('site'),
      id: targetIdSchema,
      name: targetNameSchema(SITE_NAME_MAX_LENGTH, '站点名称快照'),
    })
    .strict(),
  z
    .object({
      type: z.literal('site'),
      id: targetIdSchema,
      change: targetChangeSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal('account'),
      id: targetIdSchema,
      change: targetChangeSchema,
    })
    .strict(),
])
export type OperationLogTarget = z.infer<typeof operationLogTargetSchema>

/**
 * 从存储列解析目标快照；格式损坏、空数组、编号重复或超出可存储字节边界
 * 直接抛错暴露，不静默降级。与写入契约共用同一组不变式，保证合法写入都能回读。
 */
export function parseOperationLogTargets(raw: string): OperationLogTarget[] {
  if (utf8ByteLength(raw) > OPERATION_LOG_TARGETS_MAX_BYTES)
    throw new Error('Corrupted operation_log targets')
  const parsed: unknown = JSON.parse(raw)
  if (!Array.isArray(parsed) || parsed.length === 0)
    throw new Error('Corrupted operation_log targets')
  const ids = new Set<number>()
  return parsed.map((item) => {
    const result = operationLogTargetSchema.safeParse(item)
    if (!result.success) throw new Error('Corrupted operation_log targets')
    if (ids.has(result.data.id)) throw new Error('Corrupted operation_log targets')
    ids.add(result.data.id)
    return result.data
  })
}

/**
 * 从存储列解析变更字段名数组，并按模块核对只包含已知字段名；
 * 格式损坏或字段未知直接抛错暴露。
 */
export function parseOperationLogChangedFields(module: OperationLogModule, raw: string): string[] {
  const parsed: unknown = JSON.parse(raw)
  const allowed = OPERATION_LOG_CHANGED_FIELDS[module] as readonly string[]
  if (
    !Array.isArray(parsed) ||
    parsed.length === 0 ||
    !parsed.every((item): item is string => typeof item === 'string')
  )
    throw new Error('Corrupted operation_log changed_fields')
  const directionMarker = (item: string) =>
    (OPERATION_LOG_TOGGLE_DIRECTIONS as readonly string[]).includes(item)
  const directionIndex = parsed.findIndex(directionMarker)
  if (directionIndex !== -1) {
    // 方向标识只允许出现在站点 / 账号的 [is_active, 方向] 固定形状里。
    if (
      (module !== 'sites' && module !== 'accounts') ||
      parsed.length !== 2 ||
      parsed[0] !== 'is_active' ||
      directionIndex !== 1
    )
      throw new Error('Corrupted operation_log changed_fields')
    return parsed
  }
  if (parsed.some((item) => !allowed.includes(item)))
    throw new Error('Corrupted operation_log changed_fields')
  return parsed
}

/** 客户端上下文：所有字段可空，不包含原始 User-Agent 字符串。 */
export interface OperationLogClientFields {
  /** 可信来源 IP（IPv4 或 IPv6），无法识别时为 null。 */
  client_ip: string | null
  device_type: OperationLogDeviceType | null
  browser: OperationLogBrowser | null
  /** 可识别的浏览器版本（数字与点，最多 32 字符）；无法识别时为 null。 */
  browser_version: string | null
  os: OperationLogOperatingSystem | null
  /** 可识别的操作系统版本（数字与点，最多 32 字符）；无法识别时为 null。 */
  os_version: string | null
}

/** 全空客户端上下文，供尚未接入采集的业务调用点显式占位。 */
export const emptyOperationLogClient = (): OperationLogClientFields => ({
  client_ip: null,
  device_type: null,
  browser: null,
  browser_version: null,
  os: null,
  os_version: null,
})

/** 可信来源 IP 的合法形态（IPv4 或 IPv6）；采集与写入校验共用同一规则。 */
export const operationLogClientIpSchema = z.union([z.ipv4(), z.ipv6()])

const clientIpSchema = operationLogClientIpSchema.nullable().default(null)

/** 版本号文本上限（数字与点，1–4 段、每段最多 6 位数字）。 */
export const OPERATION_LOG_VERSION_MAX_LENGTH = 32

/** 判断版本号是否符合可存储的封闭格式（与写入契约和数据库长度约束一致）。 */
export const isOperationLogVersion = (value: string): boolean =>
  value.length <= OPERATION_LOG_VERSION_MAX_LENGTH && /^\d{1,6}(\.\d{1,6}){0,3}$/.test(value)

const versionSchema = z
  .string()
  .trim()
  .max(OPERATION_LOG_VERSION_MAX_LENGTH, '版本号最多 32 个字符')
  .refine((value) => value === '' || isOperationLogVersion(value), '版本号只能由 1–4 段数字组成')
  .nullable()
  .default(null)
  .transform((value) => (value === '' ? null : value))

const nullableIdSchema = targetIdSchema.nullable().default(null)

const objectNameSchema = z
  .string()
  .trim()
  .min(1, '对象名称不能为空')
  .max(DOMAIN_NAME_MAX_LENGTH, `对象名称最多 ${DOMAIN_NAME_MAX_LENGTH} 个字符`)
  .nullable()
  .default(null)

const changedFieldsSchema = z
  .array(z.string().min(1).max(64))
  .max(32)
  .nullable()
  .default(null)
  .transform((items) => {
    if (!items || items.length === 0) return null
    const unique: string[] = []
    for (const item of items) if (!unique.includes(item)) unique.push(item)
    return unique
  })

const targetsSchema = z
  .array(operationLogTargetSchema)
  .min(1, '目标快照不能为空')
  .refine(
    (targets) => utf8ByteLength(JSON.stringify(targets)) <= OPERATION_LOG_TARGETS_MAX_BYTES,
    `目标快照 JSON 最多 ${OPERATION_LOG_TARGETS_MAX_BYTES} 字节（UTF-8）`,
  )
  .nullable()
  .default(null)

/**
 * 写入事件的基础形状。对象字段使用 `module` / `action` 的封闭枚举；
 * 未提供的可空字段归一为 null。未知键一律拒绝，避免请求体、原始 UA、
 * 密码、令牌、Cookie、原始异常或其它任意值混入存储。
 */
const operationLogEventBaseSchema = z
  .object({
    module: z.enum(OPERATION_LOG_MODULES),
    action: z.enum(OPERATION_LOG_ACTIONS),
    result: z.enum(OPERATION_LOG_RESULTS),
    reason_code: z.enum(OPERATION_LOG_REASON_CODES).nullable().default(null),
    client_ip: clientIpSchema,
    device_type: z.enum(OPERATION_LOG_DEVICE_TYPES).nullable().default(null),
    browser: z.enum(OPERATION_LOG_BROWSERS).nullable().default(null),
    browser_version: versionSchema,
    os: z.enum(OPERATION_LOG_OPERATING_SYSTEMS).nullable().default(null),
    os_version: versionSchema,
    object_id: nullableIdSchema,
    object_name: objectNameSchema,
    changed_fields: changedFieldsSchema,
    targets: targetsSchema,
  })
  .strict()

interface ActionPolicy {
  results: readonly OperationLogResult[]
  /** 失败时允许的固定原因码；成功事件不得带原因码。 */
  reasons: readonly OperationLogReasonCode[]
  /** partial（部分完成）时允许的原因码，仅站点账号名单使用。 */
  partialReasons?: readonly OperationLogReasonCode[]
}

/**
 * 动作策略：结果种类与失败 / 部分完成原因码的封闭矩阵。
 * 成功统一不允许原因码；只有站点账号名单可能出现 partial（部分完成）。
 */
const ACTION_POLICIES: Readonly<Record<string, ActionPolicy | undefined>> = {
  'auth:setup': {
    results: ['success', 'failure'],
    reasons: [
      'already_setup',
      'invalid_setup_token',
      'setup_token_unconfigured',
      'invalid_input',
      'internal_error',
    ],
  },
  'auth:login': {
    results: ['success', 'failure'],
    reasons: ['invalid_credentials', 'locked_out', 'not_setup', 'invalid_input', 'internal_error'],
  },
  'auth:logout': { results: ['success'], reasons: [] },
  'domains:create': {
    results: ['success', 'failure'],
    reasons: ['invalid_input', 'duplicate_name', 'internal_error'],
  },
  'domains:update': {
    results: ['success', 'failure'],
    reasons: ['invalid_input', 'invalid_id', 'not_found', 'duplicate_name', 'internal_error'],
  },
  'domains:delete': {
    results: ['success', 'failure'],
    reasons: ['invalid_id', 'not_found', 'internal_error'],
  },
  'domains:batch_delete': {
    results: ['success', 'failure'],
    reasons: ['invalid_input', 'batch_conflict', 'internal_error'],
  },
  'sites:create': {
    results: ['success', 'failure'],
    reasons: ['invalid_input', 'duplicate_name', 'internal_error'],
  },
  'sites:update': {
    results: ['success', 'failure'],
    reasons: ['invalid_input', 'invalid_id', 'not_found', 'duplicate_name', 'internal_error'],
  },
  'sites:delete': {
    results: ['success', 'failure'],
    reasons: ['invalid_id', 'not_found', 'internal_error'],
  },
  'sites:toggle_active': {
    results: ['success', 'failure'],
    reasons: ['invalid_input', 'invalid_id', 'not_found', 'internal_error'],
  },
  'sites:batch_delete': {
    results: ['success', 'failure'],
    reasons: ['invalid_input', 'batch_conflict', 'batch_too_large', 'internal_error'],
  },
  'sites:set_accounts': {
    results: ['success', 'failure', 'partial'],
    reasons: ['invalid_input', 'invalid_id', 'not_found', 'internal_error'],
    partialReasons: ['partial_completion', 'internal_error'],
  },
  'accounts:create': {
    results: ['success', 'failure'],
    reasons: ['invalid_input', 'internal_error'],
  },
  'accounts:update': {
    results: ['success', 'failure'],
    reasons: ['invalid_input', 'invalid_id', 'not_found', 'internal_error'],
  },
  'accounts:delete': {
    results: ['success', 'failure'],
    reasons: ['invalid_id', 'not_found', 'internal_error'],
  },
  'accounts:toggle_active': {
    results: ['success', 'failure'],
    reasons: ['invalid_input', 'invalid_id', 'not_found', 'internal_error'],
  },
}

/**
 * 写入事件的完整校验 schema：跨字段核对模块与动作矩阵、结果与原因码、
 * 客户端字段搭配、对象快照与变更字段白名单、批量目标快照类型与数量。
 */
export const operationLogEventSchema = operationLogEventBaseSchema.superRefine((event, ctx) => {
  const fail = (path: string, message: string) =>
    ctx.addIssue({ code: 'custom', path: [path], message })

  const allowedActions = OPERATION_LOG_ACTIONS_BY_MODULE[event.module] as readonly string[]
  if (!allowedActions.includes(event.action)) {
    fail('action', '该模块不允许此操作类型')
    return
  }
  const policy = ACTION_POLICIES[`${event.module}:${event.action}`]
  if (!policy) {
    fail('action', '该模块不允许此操作类型')
    return
  }
  if (!policy.results.includes(event.result)) {
    fail('result', '该操作不允许此结果')
    return
  }
  if (event.result === 'success') {
    if (event.reason_code !== null) fail('reason_code', '成功事件不能携带原因码')
  } else if (event.reason_code === null) {
    fail('reason_code', '失败或部分完成事件必须携带固定原因码')
  } else if (event.result === 'partial') {
    if (!(policy.partialReasons ?? []).includes(event.reason_code))
      fail('reason_code', '该操作不允许此部分完成原因码')
  } else if (!policy.reasons.includes(event.reason_code)) {
    fail('reason_code', '该操作不允许此原因码')
  }

  if (event.browser_version !== null && event.browser === null)
    fail('browser_version', '没有浏览器类型时不能带浏览器版本')
  if (event.os_version !== null && event.os === null)
    fail('os_version', '没有操作系统类型时不能带操作系统版本')

  if (event.module === 'auth') {
    if (event.object_id !== null) fail('object_id', '认证事件不记录对象编号')
    if (event.object_name !== null) fail('object_name', '认证事件不记录对象名称')
    if (event.changed_fields !== null) fail('changed_fields', '认证事件不记录变更字段')
    if (event.targets !== null) fail('targets', '认证事件不记录目标快照')
    return
  }

  if (event.action === 'batch_delete') {
    if (event.object_id !== null) fail('object_id', '批量删除事件不记录单个对象编号')
    if (event.object_name !== null) fail('object_name', '批量删除事件不记录单个对象名称')
    if (event.changed_fields !== null) fail('changed_fields', '批量删除事件不记录变更字段')
    const expectedType = event.module === 'domains' ? 'domain' : 'site'
    const targetsRequired =
      event.result === 'success' ||
      event.reason_code === 'batch_conflict' ||
      event.reason_code === 'batch_too_large'
    if (event.targets === null) {
      if (targetsRequired) fail('targets', '批量删除事件缺少完整目标快照')
    } else if (event.targets.length > OPERATION_LOG_TARGETS_MAX) {
      fail('targets', `批量删除事件最多记录 ${OPERATION_LOG_TARGETS_MAX} 个目标`)
    } else {
      const ids = new Set<number>()
      for (const target of event.targets) {
        if (target.type === 'account' || target.type !== expectedType || 'change' in target) {
          fail('targets', '目标快照类型与模块不一致')
          break
        }
        if (ids.has(target.id)) {
          fail('targets', '目标快照中编号不能重复')
          break
        }
        ids.add(target.id)
      }
    }
    return
  }

  if (event.action === 'set_accounts') {
    if (event.changed_fields !== null) fail('changed_fields', '账号名单事件不记录变更字段')
    if (event.object_name !== null && event.object_name.length > SITE_NAME_MAX_LENGTH)
      fail('object_name', `站点名称快照最多 ${SITE_NAME_MAX_LENGTH} 个字符`)
    // 成功与部分完成都必须能定位站点；成功还必须记录非空的实际增减。
    // 部分完成在无法获知已确认明细时允许 targets 为 null（缺省值），不得用空数组代替。
    if (event.result === 'success' || event.result === 'partial') {
      if (event.object_id === null) fail('object_id', '事件必须记录站点编号')
      if (event.object_name === null) fail('object_name', '事件必须记录站点名称快照')
    }
    if (event.result === 'success' && event.targets === null)
      fail('targets', '成功事件必须记录实际的账号名单变化')
    if (event.targets !== null) {
      const ids = new Set<number>()
      for (const target of event.targets) {
        if (target.type !== 'account') {
          fail('targets', '账号名单事件的目标只能是账号')
          break
        }
        if (ids.has(target.id)) {
          fail('targets', '目标账号编号不能重复')
          break
        }
        ids.add(target.id)
      }
    }
    return
  }

  // 其余动作均为单对象事件：create / update / delete / toggle_active。
  // 仅账号 update 成功且 site_ids 变化时可携带账号关联的站点增减目标。
  if (event.targets !== null) {
    const accountSiteTargetsAllowed =
      event.module === 'accounts' && event.action === 'update' && event.result === 'success'
    if (!accountSiteTargetsAllowed) {
      fail('targets', '单对象事件不记录目标快照')
    } else {
      if (event.changed_fields === null || !event.changed_fields.includes('site_ids'))
        fail('targets', '账号关联目标只能随 site_ids 变更记录')
      const targetIds = new Set<number>()
      for (const target of event.targets) {
        if (target.type !== 'site' || !('change' in target)) {
          fail('targets', '账号关联目标只能是带方向的站点编号')
          break
        }
        if (targetIds.has(target.id)) {
          fail('targets', '目标快照中编号不能重复')
          break
        }
        targetIds.add(target.id)
      }
    }
  }
  if (event.module === 'accounts' && event.object_name !== null)
    fail('object_name', '账号只记录编号，不记录名称')
  if (
    event.module !== 'accounts' &&
    event.object_name !== null &&
    event.object_name.length >
      (event.module === 'sites' ? SITE_NAME_MAX_LENGTH : DOMAIN_NAME_MAX_LENGTH)
  )
    fail(
      'object_name',
      `对象名称最多 ${event.module === 'sites' ? SITE_NAME_MAX_LENGTH : DOMAIN_NAME_MAX_LENGTH} 个字符`,
    )
  if (
    event.module === 'domains' &&
    event.object_name !== null &&
    !DOMAIN_NAME_PATTERN.test(event.object_name)
  )
    fail('object_name', '域名名称快照格式无效')

  if (event.result === 'success') {
    if (event.object_id === null) fail('object_id', '成功事件必须记录对象编号')
    if (event.module !== 'accounts' && event.object_name === null)
      fail('object_name', '成功事件必须记录对象名称快照')
    if (event.action === 'delete') {
      if (event.changed_fields !== null) fail('changed_fields', '删除事件不记录变更字段')
    } else if (event.changed_fields === null) {
      fail('changed_fields', '成功事件必须记录变更字段')
    } else if (event.action === 'toggle_active') {
      const legacyShape =
        event.changed_fields.length === 1 && event.changed_fields[0] === 'is_active'
      const directedShape =
        event.changed_fields.length === 2 &&
        event.changed_fields[0] === 'is_active' &&
        (OPERATION_LOG_TOGGLE_DIRECTIONS as readonly string[]).includes(
          event.changed_fields[1] ?? '',
        )
      if (!legacyShape && !directedShape)
        fail('changed_fields', '启停事件只能记录 is_active 与受限方向标识')
    } else {
      const allowed = OPERATION_LOG_CHANGED_FIELDS[event.module] as readonly string[]
      if (event.changed_fields.some((field) => !allowed.includes(field)))
        fail('changed_fields', '变更字段包含未知字段名')
    }
  } else {
    if (event.changed_fields !== null) fail('changed_fields', '未成功的单对象事件不记录变更字段')
  }
})

/** 校验并规范化后的写入事件（不含时间戳；时间由服务端写入入口生成）。 */
export type OperationLogEvent = z.infer<typeof operationLogEventSchema>

export const OPERATION_LOG_DAY_MS = 24 * 60 * 60 * 1000
export const OPERATION_LOG_MAX_WINDOW_DAYS = 30
export const OPERATION_LOG_MAX_WINDOW_MS = OPERATION_LOG_MAX_WINDOW_DAYS * OPERATION_LOG_DAY_MS

export const OPERATION_LOG_RANGES = ['today', '7d', '14d', '30d'] as const
export type OperationLogRange = (typeof OPERATION_LOG_RANGES)[number]

export const OPERATION_LOG_DEFAULT_RANGE: OperationLogRange = '7d'

/** 相对当前时刻的范围天数；today 以本地日界计算，不使用该值。 */
export const OPERATION_LOG_RANGE_DAYS: Record<Exclude<OperationLogRange, 'today'>, number> = {
  '7d': 7,
  '14d': 14,
  '30d': 30,
}

export const OPERATION_LOG_MIN_TZ_OFFSET_MINUTES = -840
export const OPERATION_LOG_MAX_TZ_OFFSET_MINUTES = 840

/** 搜索词去除首尾空格后最多 253 个字符（域名最大长度）；空白输入等同于未提供。 */
const searchQuerySchema = z
  .string()
  .trim()
  .max(DOMAIN_NAME_MAX_LENGTH, `搜索词最多 ${DOMAIN_NAME_MAX_LENGTH} 个字符`)
  .transform((value) => (value.length > 0 ? value : undefined))
  .optional()

/**
 * 操作日志列表查询参数。
 * - range：today（服务端按系统生效时区计算的当地自然日起点至今）或 7d / 14d / 30d
 *   （截至服务器当前时刻的精确 24 小时整数倍）；缺省 7d。服务端最大窗口固定为 30×24 小时。
 * - tzOffset：仅为兼容旧客户端保留的浏览器偏移参数，范围 -840..840 的整数；提供时仍按原边界
 *   校验（非法返回 400），但服务端一律忽略，不再参与 today 的日界计算，也不能覆盖系统时区。
 * - result / module / action：精确筛选；result=partial 可筛出部分完成的名单事件。
 * - q：同时匹配对象名称快照与批量目标中的域名 / 站点名称（ASCII 不区分大小写）。
 */
export const operationLogListQuerySchema = z
  .object({
    range: z.enum(OPERATION_LOG_RANGES).default(OPERATION_LOG_DEFAULT_RANGE),
    tzOffset: z.coerce
      .number()
      .int('时区偏移必须是整数')
      .min(OPERATION_LOG_MIN_TZ_OFFSET_MINUTES, '时区偏移超出范围')
      .max(OPERATION_LOG_MAX_TZ_OFFSET_MINUTES, '时区偏移超出范围')
      .optional(),
    result: z.enum(OPERATION_LOG_RESULTS).optional(),
    module: z.enum(OPERATION_LOG_MODULES).optional(),
    action: z.enum(OPERATION_LOG_ACTIONS).optional(),
    q: searchQuerySchema,
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .refine(({ page, pageSize }) => Number.isSafeInteger((page - 1) * pageSize), {
    message: '分页偏移超出范围',
    path: ['page'],
  })

export type OperationLogListQuery = z.infer<typeof operationLogListQuerySchema>

/** 列表项：不含批量目标明细，只带目标数量。 */
export interface OperationLogSummaryDto {
  id: number
  occurred_at: string
  module: OperationLogModule
  action: OperationLogAction
  result: OperationLogResult
  reason_code: OperationLogReasonCode | null
  client_ip: string | null
  device_type: OperationLogDeviceType | null
  browser: OperationLogBrowser | null
  browser_version: string | null
  os: OperationLogOperatingSystem | null
  os_version: string | null
  object_id: number | null
  object_name: string | null
  changed_fields: string[] | null
  target_count: number | null
}

/** 详情：在列表项之上带完整目标快照（单对象或非批量事件为 null）。 */
export interface OperationLogDetailDto extends OperationLogSummaryDto {
  targets: OperationLogTarget[] | null
}

/**
 * `range=today` 时实际查询采用的系统时区与当地日期快照。
 * 服务端用它计算当日窗口，前端必须用同一快照解释筛选与展示，不采信客户端参数。
 */
export interface OperationLogTodaySnapshot {
  timeZone: EffectiveTimeZone
  /** 系统生效时区下的当地纯日期 `YYYY-MM-DD`。 */
  localDate: string
}

/**
 * 列表响应：`total` 为应用时间窗口与筛选后的总数；`from`/`to` 为实际生效的 UTC 时间界。
 * 仅 `range=today` 响应附带 `today` 快照；滚动窗口不读取系统时区设置，也不带该字段。
 */
export interface OperationLogListDto {
  logs: OperationLogSummaryDto[]
  total: number
  page: number
  pageSize: number
  range: OperationLogRange
  from: string
  to: string
  today?: OperationLogTodaySnapshot
}

/**
 * 在边界处校验并规范化列表响应中的 today 快照（不可信输入）：
 * 时区必须是规范化的 IANA/UTC 设置或合法旧固定偏移，日期必须是时区换算支持的
 * 公历日期（年份 1–9999）；结构或取值非法返回 null。
 */
export function parseOperationLogTodaySnapshot(value: unknown): OperationLogTodaySnapshot | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const snapshot = value as Record<string, unknown>
  const localDate = snapshot.localDate
  if (typeof localDate !== 'string' || !isValidCalendarDate(localDate)) return null
  try {
    addLocalDays(localDate, 0)
  } catch {
    return null
  }
  const rawZone = snapshot.timeZone
  if (typeof rawZone !== 'object' || rawZone === null || Array.isArray(rawZone)) return null
  const zone = rawZone as Record<string, unknown>
  let timeZone: EffectiveTimeZone | null = null
  if (zone.kind === 'iana') {
    timeZone = parseTimeZoneSetting(zone.name)
  } else if (zone.kind === 'fixed-offset') {
    timeZone = parseLegacyOffsetTimeZone(zone.offsetMinutes)
  }
  if (timeZone === null) return null
  return { timeZone, localDate }
}
