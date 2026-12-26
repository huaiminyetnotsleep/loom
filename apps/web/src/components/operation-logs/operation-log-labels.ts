import {
  OPERATION_LOG_ACTIONS,
  OPERATION_LOG_ACTIONS_BY_MODULE,
} from '@loom/contracts/operation-logs'
import type {
  OperationLogAction,
  OperationLogBrowser,
  OperationLogDeviceType,
  OperationLogDetailDto,
  OperationLogModule,
  OperationLogOperatingSystem,
  OperationLogReasonCode,
  OperationLogResult,
  OperationLogTarget,
  OperationLogSummaryDto,
} from '@loom/contracts/operation-logs'

/** 操作日志筛选/展示所需的日志字段子集。 */
export type OperationLogLike = Pick<
  OperationLogSummaryDto,
  'module' | 'action' | 'result' | 'object_id' | 'object_name' | 'changed_fields' | 'target_count'
>

/** 模块中文名：系统 / 域名 / 站点 / 账号。 */
export const OPERATION_LOG_MODULE_LABELS: Record<OperationLogModule, string> = {
  auth: '系统',
  domains: '域名',
  sites: '站点',
  accounts: '账号',
}

/** 结果中文名：成功 / 失败 / 部分完成。 */
export const OPERATION_LOG_RESULT_LABELS: Record<OperationLogResult, string> = {
  success: '成功',
  failure: '失败',
  partial: '部分完成',
}

/** 固定失败/部分完成原因的中文文案；只展示这里列出的原因码，不显示原始异常。 */
const OPERATION_LOG_REASON_LABELS: Record<OperationLogReasonCode, string> = {
  invalid_input: '输入内容无效',
  invalid_id: '对象编号无效',
  not_found: '对象不存在',
  duplicate_name: '名称重复',
  batch_conflict: '批量删除冲突，目标已变化',
  batch_too_large: '批量删除请求过大',
  already_setup: '系统已完成初始化',
  invalid_setup_token: '初始化令牌无效',
  setup_token_unconfigured: '未配置初始化令牌',
  not_setup: '系统尚未初始化',
  locked_out: '尝试次数过多，已暂时锁定',
  invalid_credentials: '登录凭据无效',
  partial_completion: '写入后回读结果不一致',
  internal_error: '服务内部错误',
}

/** 指定模块下操作类型的中文名称（用于模块已选时的下拉与列表展示）。 */
const MODULE_ACTION_LABELS: Record<
  OperationLogModule,
  Partial<Record<OperationLogAction, string>>
> = {
  auth: {
    setup: '初始化系统',
    login: '登录',
    logout: '退出登录',
  },
  domains: {
    create: '新建域名',
    update: '编辑域名',
    delete: '删除域名',
    batch_delete: '批量删除域名',
  },
  sites: {
    create: '新建站点',
    update: '编辑站点',
    delete: '删除站点',
    toggle_active: '启停站点',
    batch_delete: '批量删除站点',
    set_accounts: '修改站点账号',
  },
  accounts: {
    create: '新建账号',
    update: '编辑账号',
    delete: '删除账号',
    toggle_active: '启停账号',
  },
}

/** 未限定模块时的通用操作类型名称（类型下拉的「全部模块」状态）。 */
const GENERIC_ACTION_LABELS: Record<OperationLogAction, string> = {
  setup: '初始化系统',
  login: '登录',
  logout: '退出登录',
  create: '新建',
  update: '编辑',
  delete: '删除',
  toggle_active: '切换启用状态',
  batch_delete: '批量删除',
  set_accounts: '修改站点账号',
}

/** 模块对应的对象名词；系统事件没有业务对象。 */
function operationLogModuleNoun(module: OperationLogModule): string | null {
  if (module === 'domains') return '域名'
  if (module === 'sites') return '站点'
  if (module === 'accounts') return '账号'
  return null
}

/** 指定模块/操作类型的中文名称；模块为 null 时用通用名称。 */
export function operationLogActionTypeLabel(
  module: OperationLogModule | null,
  action: OperationLogAction,
): string {
  if (module === null) return GENERIC_ACTION_LABELS[action]
  return MODULE_ACTION_LABELS[module][action] ?? GENERIC_ACTION_LABELS[action]
}

/** 模块筛选下拉的可选项（系统 / 域名 / 站点 / 账号）。 */
export function operationLogModuleOptions() {
  return [
    { value: 'auth', label: OPERATION_LOG_MODULE_LABELS.auth },
    { value: 'domains', label: OPERATION_LOG_MODULE_LABELS.domains },
    { value: 'sites', label: OPERATION_LOG_MODULE_LABELS.sites },
    { value: 'accounts', label: OPERATION_LOG_MODULE_LABELS.accounts },
  ] as const satisfies readonly { value: OperationLogModule; label: string }[]
}

/**
 * 操作类型下拉的可选项：模块已选时只列出该模块允许的类型，避免选出服务端
 * 必然无结果的矛盾组合；模块未选时按封闭顺序列出通用名称。
 */
export function operationLogActionOptions(module: OperationLogModule | null) {
  const actions: readonly OperationLogAction[] =
    module === null ? OPERATION_LOG_ACTIONS : OPERATION_LOG_ACTIONS_BY_MODULE[module]
  return actions.map((action) => ({
    value: action,
    label: operationLogActionTypeLabel(module, action),
  }))
}

/** 启停事件变更字段里的方向标识；旧记录缺少方向时返回 unknown。 */
export type OperationLogToggleDirection = 'enabled' | 'disabled' | 'unknown'

const TOGGLE_DIRECTION_MARKERS = new Set(['is_active:enabled', 'is_active:disabled'])

/** 是否为仅用于表示启停方向的随行标识，不是可展示的变更字段。 */
function isOperationLogToggleDirectionMarker(field: string): boolean {
  return TOGGLE_DIRECTION_MARKERS.has(field)
}

/**
 * 判断启停方向：只读取 changed_fields 里的方向标识，旧数据仅有 is_active 时
 * 方向未知，绝不根据当前实体状态推断。
 */
function getOperationLogToggleDirection(
  changedFields: readonly string[] | null,
): OperationLogToggleDirection | null {
  if (changedFields === null) return null
  const enabled = changedFields.includes('is_active:enabled')
  const disabled = changedFields.includes('is_active:disabled')
  if (enabled !== disabled) return enabled ? 'enabled' : 'disabled'
  if (enabled || disabled || changedFields.includes('is_active')) return 'unknown'
  return null
}

/** 启停方向的详情文案；未知方向保持中性。 */
export function operationLogToggleDirectionLabel(direction: OperationLogToggleDirection): string {
  if (direction === 'enabled') return '启用'
  if (direction === 'disabled') return '停用'
  return '切换启用状态（方向未知）'
}

/**
 * 列表、卡片与详情标题使用的操作类型文案：
 * 启停事件按方向显示「启用/停用 + 模块名词」，方向未知的旧记录显示中性的「切换…启用状态」。
 */
export function operationLogActionLabel(
  log: Pick<OperationLogLike, 'module' | 'action' | 'changed_fields'>,
): string {
  if (log.action === 'toggle_active') {
    const noun = operationLogModuleNoun(log.module)
    const direction = getOperationLogToggleDirection(log.changed_fields)
    if (noun === null) return '切换启用状态'
    if (direction === 'enabled') return `启用${noun}`
    if (direction === 'disabled') return `停用${noun}`
    return `切换${noun}启用状态`
  }
  return operationLogActionTypeLabel(log.module, log.action)
}

/** 各模块允许的变更字段中文标签；未知字段不展示，避免泄露原始字段名。 */
const CHANGED_FIELD_LABELS: Record<
  Exclude<OperationLogModule, 'auth'>,
  Partial<Record<string, string>>
> = {
  domains: {
    name: '域名名称',
    expires_on: '到期日期',
    notes: '备注',
    tags: '标签',
    registered_on: '注册日期',
    registrar_site_id: '注册商站点',
    registrar_account_id: '注册商账号',
    dns_site_id: 'DNS 站点',
    dns_account_id: 'DNS 账号',
    is_free: '免费状态',
    purchase_amount: '购买金额',
    purchase_currency: '购买币种',
    renewal_amount: '续费金额',
    renewal_currency: '续费币种',
  },
  sites: {
    name: '站点名称',
    url: '网址',
    category: '分类',
    icon_url: '图标地址',
    notes: '备注',
    is_active: '启用状态',
  },
  accounts: {
    name: '账号名称',
    identifier: '登录账号',
    email: '绑定邮箱',
    tags: '标签',
    site_ids: '关联站点',
    password_location: '密码库位置',
    notes: '备注',
    is_active: '启用状态',
  },
}

/** 把变更字段名映射为中文标签；方向标识与未知字段被过滤掉。 */
function operationLogChangedFieldLabels(
  module: OperationLogModule,
  changedFields: readonly string[] | null,
): string[] {
  if (changedFields === null || module === 'auth') return []
  const labels: string[] = []
  for (const field of changedFields) {
    if (isOperationLogToggleDirectionMarker(field)) continue
    const label = CHANGED_FIELD_LABELS[module][field]
    if (label && !labels.includes(label)) labels.push(label)
  }
  return labels
}

/** 变更内容的展示摘要：启停事件显示方向（旧数据中性），其余事件显示中文标签列表。 */
export type OperationLogChangedSummary =
  { kind: 'toggle'; direction: OperationLogToggleDirection } | { kind: 'fields'; labels: string[] }

export function summarizeOperationLogChangedFields(
  log: Pick<OperationLogLike, 'module' | 'action' | 'changed_fields'>,
): OperationLogChangedSummary | null {
  if (log.changed_fields === null || log.changed_fields.length === 0) return null
  if (log.action === 'toggle_active') {
    return {
      kind: 'toggle',
      direction: getOperationLogToggleDirection(log.changed_fields) ?? 'unknown',
    }
  }
  const labels = operationLogChangedFieldLabels(log.module, log.changed_fields)
  return labels.length > 0 ? { kind: 'fields', labels } : null
}

/** 表格、卡片与详情「操作对象」的展示内容。 */
export interface OperationLogObjectInfo {
  /** 主文本；null 表示没有可展示的对象（显示空值占位「—」）。 */
  primary: string | null
  /** 次文本（如编号、目标数量）；以淡色显示。 */
  secondary: string | null
  /** 主文本是否为编号（等宽字体）。 */
  mono: boolean
  /** 主文本是否为「明细不可用」等低对比提示。 */
  muted: boolean
}

/**
 * 操作对象快照的展示映射：
 * - 系统事件没有业务对象；
 * - 域名/站点展示名称快照 + 编号；账号只展示编号，不展示或反查登录名；
 * - 批量删除展示目标数量，数量未知展示「明细不可用」；
 * - 站点账号名单展示站点名称/编号与变更数量，缺失时明确显示「明细不可用」；
 * - 账号修改关联站点时附加变更数量，未知时显示「关联站点明细不可用」。
 */
export function operationLogObjectInfo(
  log: Pick<
    OperationLogLike,
    'module' | 'action' | 'object_id' | 'object_name' | 'changed_fields' | 'target_count'
  >,
): OperationLogObjectInfo {
  if (log.module === 'auth') {
    return { primary: null, secondary: null, mono: false, muted: false }
  }

  const noun = operationLogModuleNoun(log.module)
  // 账号事件只使用编号快照；即使上游意外带入名称也不展示。
  const objectName = log.module === 'accounts' ? null : log.object_name

  if (log.action === 'batch_delete') {
    if (log.target_count === null) {
      return { primary: '明细不可用', secondary: null, mono: false, muted: true }
    }
    return {
      primary: `${log.target_count} 个${noun}`,
      secondary: null,
      mono: false,
      muted: false,
    }
  }

  if (log.action === 'set_accounts') {
    const name = objectName
    const id = log.object_id
    const countLine = log.target_count === null ? '明细不可用' : `${log.target_count} 个账号变更`
    if (name === null && id === null) {
      return {
        primary: countLine,
        secondary: null,
        mono: false,
        muted: log.target_count === null,
      }
    }
    const primary = name ?? `#${id}`
    const parts: string[] = []
    if (name !== null && id !== null) parts.push(`#${id}`)
    parts.push(countLine)
    return {
      primary,
      secondary: parts.join(' · '),
      mono: name === null,
      muted: false,
    }
  }

  if (
    log.module === 'accounts' &&
    log.action === 'update' &&
    log.changed_fields?.includes('site_ids')
  ) {
    const siteLine =
      log.target_count === null ? '关联站点明细不可用' : `关联站点 ${log.target_count} 项`
    if (objectName !== null) {
      return {
        primary: objectName,
        secondary: [log.object_id !== null ? `#${log.object_id}` : null, siteLine]
          .filter((part): part is string => part !== null)
          .join(' · '),
        mono: false,
        muted: false,
      }
    }
    if (log.object_id !== null) {
      return { primary: `#${log.object_id}`, secondary: siteLine, mono: true, muted: false }
    }
    return { primary: siteLine, secondary: null, mono: false, muted: true }
  }

  if (objectName !== null) {
    return {
      primary: objectName,
      secondary: log.object_id !== null ? `#${log.object_id}` : null,
      mono: false,
      muted: false,
    }
  }
  if (log.object_id !== null) {
    return { primary: `#${log.object_id}`, secondary: null, mono: true, muted: false }
  }
  return { primary: null, secondary: null, mono: false, muted: false }
}

/** 详情按钮的无障碍名称：包含操作类型与操作对象，避免每行只读成「查看详情」。 */
export function operationLogDetailButtonLabel(
  log: Pick<
    OperationLogLike,
    'module' | 'action' | 'object_id' | 'object_name' | 'changed_fields' | 'target_count'
  >,
): string {
  const info = operationLogObjectInfo(log)
  const objectText = info.primary ?? info.secondary
  const parts = [operationLogActionLabel(log)]
  if (objectText !== null) parts.push(objectText)
  return `查看 ${parts.join(' ')} 详情`
}

/** 目标快照条目的展示映射；保持传入数组的顺序（批量删除为快照顺序）。 */
export interface OperationLogTargetEntry {
  key: string
  typeLabel: string
  id: number
  /** 快照名称；账号名单或账号关联站点目标没有名称，为 null。 */
  name: string | null
  change: 'added' | 'removed' | null
  changeLabel: '新增' | '移除' | null
}

const TARGET_TYPE_LABELS: Record<OperationLogTarget['type'], string> = {
  domain: '域名',
  site: '站点',
  account: '账号',
}

export function describeOperationLogTarget(target: OperationLogTarget): OperationLogTargetEntry {
  const change = 'change' in target ? target.change : null
  const name = 'name' in target ? target.name : null
  return {
    key: `${target.type}-${target.id}-${change ?? 'name'}`,
    typeLabel: TARGET_TYPE_LABELS[target.type],
    id: target.id,
    name,
    change,
    changeLabel: change === null ? null : change === 'added' ? '新增' : '移除',
  }
}

/** 详情页目标列表每页条数；目标总数可达上千项，分段展示且不丢项。 */
export const OPERATION_LOG_TARGET_PAGE_SIZE = 50

export interface OperationLogTargetPage {
  items: readonly OperationLogTarget[]
  page: number
  pageSize: number
  total: number
  pageCount: number
  /** 当前页首条的 1 起始序号；空列表为 0。 */
  start: number
  /** 当前页末条的 1 起始序号；空列表为 0。 */
  end: number
}

/** 目标快照分页：页码自动夹在有效范围，超过 1000 项也完整切片不丢项。 */
export function paginateOperationLogTargets(
  targets: readonly OperationLogTarget[],
  page: number,
  pageSize: number = OPERATION_LOG_TARGET_PAGE_SIZE,
): OperationLogTargetPage {
  const safePageSize = Math.max(1, Math.trunc(pageSize))
  const total = targets.length
  const pageCount = Math.max(1, Math.ceil(total / safePageSize))
  const requested = Number.isFinite(page) ? Math.trunc(page) : 1
  const currentPage = Math.min(Math.max(1, requested), pageCount)
  const startIndex = (currentPage - 1) * safePageSize
  const items = targets.slice(startIndex, startIndex + safePageSize)
  return {
    items,
    page: currentPage,
    pageSize: safePageSize,
    total,
    pageCount,
    start: total === 0 ? 0 : startIndex + 1,
    end: Math.min(currentPage * safePageSize, total),
  }
}

/** 详情的事件相关目标区块：批量删除、站点账号名单、账号关联站点变更。 */
export interface OperationLogTargetSection {
  kind: 'batch_delete' | 'set_accounts' | 'account_sites'
  title: string
  /** 部分完成时的说明；目标为空时明确为明细不可用，不猜测增减。 */
  note: string | null
  /** targets 为 null 时视为该事件的明细不可用。 */
  unavailable: boolean
  targets: readonly OperationLogTarget[] | null
}

export function operationLogTargetSection(
  detail: Pick<
    OperationLogDetailDto,
    'module' | 'action' | 'result' | 'targets' | 'target_count' | 'changed_fields'
  >,
): OperationLogTargetSection | null {
  if (detail.action === 'batch_delete') {
    if (detail.module !== 'domains' && detail.module !== 'sites') return null
    return {
      kind: 'batch_delete',
      title: '批量删除目标',
      note: null,
      unavailable: detail.targets === null,
      targets: detail.targets,
    }
  }
  if (detail.action === 'set_accounts') {
    const partial = detail.result === 'partial'
    return {
      kind: 'set_accounts',
      title: '账号名单变更',
      note: partial
        ? detail.targets === null
          ? '部分完成，具体变更明细不可用。'
          : '部分完成，以下为已确认生效的变更。'
        : null,
      unavailable: detail.targets === null,
      targets: detail.targets,
    }
  }
  if (
    detail.module === 'accounts' &&
    detail.action === 'update' &&
    (detail.changed_fields?.includes('site_ids') ||
      detail.target_count !== null ||
      detail.targets !== null)
  ) {
    return {
      kind: 'account_sites',
      title: '关联站点变更',
      note: null,
      unavailable: detail.targets === null,
      targets: detail.targets,
    }
  }
  return null
}

/** 设备类型中文名。 */
const OPERATION_LOG_DEVICE_TYPE_LABELS: Record<OperationLogDeviceType, string> = {
  desktop: '桌面设备',
  mobile: '手机',
  tablet: '平板',
  bot: '自动程序',
  other: '其他设备',
}

/** 浏览器中文/品牌名。 */
const OPERATION_LOG_BROWSER_LABELS: Record<OperationLogBrowser, string> = {
  chrome: 'Chrome',
  edge: 'Edge',
  firefox: 'Firefox',
  safari: 'Safari',
  opera: 'Opera',
  samsung: 'Samsung Internet',
  other: '其他浏览器',
}

/** 操作系统名称。 */
const OPERATION_LOG_OS_LABELS: Record<OperationLogOperatingSystem, string> = {
  windows: 'Windows',
  macos: 'macOS',
  linux: 'Linux',
  ios: 'iOS',
  android: 'Android',
  chromeos: 'ChromeOS',
  other: '其他系统',
}

/** 浏览器展示文本：品牌名 + 可识别版本；没有浏览器类型时即使带版本也不展示版本。 */
export function formatOperationLogBrowser(
  browser: OperationLogBrowser | null,
  version: string | null,
): string | null {
  if (browser === null) return null
  const label = OPERATION_LOG_BROWSER_LABELS[browser]
  const trimmed = version?.trim() ?? ''
  return trimmed ? `${label} ${trimmed}` : label
}

/** 操作系统展示文本：系统名 + 可识别版本；没有系统类型时不单独展示版本。 */
export function formatOperationLogOperatingSystem(
  os: OperationLogOperatingSystem | null,
  version: string | null,
): string | null {
  if (os === null) return null
  const label = OPERATION_LOG_OS_LABELS[os]
  const trimmed = version?.trim() ?? ''
  return trimmed ? `${label} ${trimmed}` : label
}

/** 设备类型的中文名称；缺失为 null（界面显示空值占位「—」）。 */
export function formatOperationLogDeviceType(
  deviceType: OperationLogDeviceType | null,
): string | null {
  return deviceType === null ? null : OPERATION_LOG_DEVICE_TYPE_LABELS[deviceType]
}

/** 结果对应的中文标签。 */
export function operationLogResultLabel(result: OperationLogResult): string {
  return OPERATION_LOG_RESULT_LABELS[result]
}

/** 固定原因码对应的中文文案；无原因返回 null。 */
export function operationLogReasonLabel(reason: OperationLogReasonCode | null): string | null {
  return reason === null ? null : OPERATION_LOG_REASON_LABELS[reason]
}
