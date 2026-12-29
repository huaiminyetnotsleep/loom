import {
  manualNotificationExecuteRequestSchema,
  manualNotificationPreviewRequestSchema,
  type ManualNotificationErrorCode,
  type ManualNotificationExecuteDto,
  type ManualNotificationPreviewDto,
  type ManualNotificationSkipReason,
  type ManualNotificationTaskType,
  type TaskLogChannelResult,
  type TaskLogDetailDto,
  type TaskLogErrorCode,
  type TaskLogFinishInput,
  type TaskLogRuntime,
} from '@loom/contracts/task-logs'
import {
  parseTypedNotificationChannelConfig,
  type NotificationChannelType,
  type NotificationContent,
  type NotificationErrorCode,
  type NotificationSettings,
} from '@loom/contracts/notifications'
import { localDateAt, type EffectiveTimeZone } from '@loom/contracts/time-zone'
import { domains, type Database } from '@loom/database/domains'
import {
  appSettings,
  notificationChannels,
  type NotificationChannelRecord,
} from '@loom/database/notifications'
import type { ServiceIssues, ServiceResult } from '../shared/service-result.js'
import { warnFixed } from '../shared/warn.js'
import {
  resolveEffectiveTimeZoneFromRaw,
  SYSTEM_TIME_ZONE_KEY,
} from '../system-settings/service.js'
import {
  decryptNotificationConfig,
  readNotificationConfigKey,
} from '../notifications/config-crypto.js'
import { notificationTestMessageContent } from '../notifications/content.js'
import { bytesToBase64, toArrayBuffer, utf8Encode } from '../notifications/encoding.js'
import {
  domainExpiryDigestContent,
  selectDueExpiryDomains,
  type DueExpiryDomain,
} from '../notifications/expiry-scan.js'
import { adaptNotificationContentForPreview } from '../notifications/adapters.js'
import { sendNotification } from '../notifications/sender.js'
import {
  NOTIFICATION_SETTINGS_KEY,
  parseStoredNotificationSettings,
} from '../notifications/service.js'
import { createTaskLogService, taskLogIssues } from './service.js'

/** 单次手动执行同时外呼的渠道上限（低于 Workers 同时连接上限，20 个渠道最多 4 轮）。 */
export const MANUAL_NOTIFICATION_MAX_CONCURRENCY = 5

/** 预览 / 手动读取数据失败时的唯一固定告警，不含载荷、异常或数据。 */
export const MANUAL_NOTIFICATION_READ_FAILURE_WARNING = '手动通知读取数据失败'

/** 手动发送处理抛出异常时的唯一固定告警，不含配置、响应或异常。 */
export const MANUAL_NOTIFICATION_SEND_FAILURE_WARNING = '手动通知发送处理异常'

/** 手动任务开始占位失败的唯一固定告警。 */
export const MANUAL_NOTIFICATION_START_FAILURE_WARNING = '手动通知任务占位失败'

/** 手动任务完成结算失败的唯一固定告警（结果未知，不重试也不重发）。 */
export const MANUAL_NOTIFICATION_SETTLEMENT_FAILURE_WARNING = '手动通知任务结算失败，结果未知'

/** 手动任务结算输入：只需任务类型与结果，其余受限字段按需提供。 */
type ManualFinishInput = Partial<TaskLogFinishInput> &
  Pick<TaskLogFinishInput, 'task_type' | 'result'>

export type ManualNotificationSnapshotError =
  | 'channel_not_found'
  | 'channel_disabled'
  | 'settings_corrupted'
  | 'settings_unavailable'
  | 'system_timezone_corrupted'
  | 'system_timezone_unavailable'
  | 'storage_error'

export type ManualNotificationServiceError = ManualNotificationErrorCode

/** 手动接口失败结果：可附带校验明细与指向已存在 / 已记录任务的编号（不暴露请求 ID）。 */
export interface ManualNotificationFailureMeta {
  issues?: ServiceIssues[]
  existing_task_log_id?: number | null
  task_log_id?: number
}

export type ManualNotificationServiceResult<T> =
  | { ok: true; value: T }
  | ({ ok: false; error: ManualNotificationServiceError } & ManualNotificationFailureMeta)

export type ManualResult<T> = ServiceResult<T, ManualNotificationServiceError> & {
  existing_task_log_id?: number | null
  task_log_id?: number
}

export interface ManualNotificationServiceOptions {
  now?: () => Date
  /** 发通知用的 fetch；缺省用全局 fetch（测试可注入假的）。 */
  fetch?: typeof fetch
  /** 任务日志记录的运行环境；缺省 node，Worker 入口传入 worker。 */
  runtime?: TaskLogRuntime
}

interface PinnedChannel {
  id: number
  type: NotificationChannelType
  name: string
  hint: string
  enabled: boolean
  updated_at: string
  config_encrypted: string
  content: NotificationContent | null
}

type TokenBinding =
  | { kind: 'test' }
  | {
      kind: 'digest'
      master_enabled: boolean
      time_zone: string | null
      due:
        | {
            id: number
            name: string
            expires_on: string
            days_left: number
          }[]
        | null
    }

interface ManualSnapshotBase {
  task_type: ManualNotificationTaskType
  /** 按渠道编号升序排列，已校验存在且启用。 */
  channels: PinnedChannel[]
  target_local_date: string | null
  domain_count: number | null
  skip_reason: ManualNotificationSkipReason | null
  token_binding: TokenBinding
}

interface ManualSnapshot extends ManualSnapshotBase {
  confirm_token: string
}

type BuildSnapshotResult =
  { ok: true; value: ManualSnapshot } | { ok: false; error: ManualNotificationSnapshotError }

const manualFailure = <T>(
  error: ManualNotificationServiceError,
  meta: ManualNotificationFailureMeta = {},
): ManualResult<T> => ({
  ok: false,
  error,
  ...(meta.issues ? { issues: meta.issues } : {}),
  ...(meta.existing_task_log_id !== undefined
    ? { existing_task_log_id: meta.existing_task_log_id }
    : {}),
  ...(meta.task_log_id !== undefined ? { task_log_id: meta.task_log_id } : {}),
})

const invalidInput = <T>(issues: ServiceIssues[]): ManualResult<T> =>
  manualFailure<T>('invalid_input', { issues })

/** 固定长度令牌的常数时间比较；长度不同也按位数差异返回 false。 */
const safeTokenEqual = (first: string, second: string): boolean => {
  if (first.length !== second.length) return false
  let diff = 0
  for (let index = 0; index < first.length; index += 1) {
    diff |= first.charCodeAt(index) ^ second.charCodeAt(index)
  }
  return diff === 0
}

const zoneKey = (zone: EffectiveTimeZone): string =>
  zone.kind === 'iana' ? `iana:${zone.name}` : `offset:${zone.offsetMinutes}`

const cloneContent = (content: NotificationContent): NotificationContent => ({
  title: content.title,
  lines: [...content.lines],
  ...(content.url !== undefined ? { url: content.url } : {}),
})

const canonicalContent = (content: NotificationContent | null) =>
  content === null
    ? null
    : {
        title: content.title,
        lines: content.lines,
        ...(content.url !== undefined ? { url: content.url } : {}),
      }

/** 把确认快照序列化为确定性的 HMAC 载荷：字段顺序固定、渠道按编号已升序。 */
const serializeSnapshot = (snapshot: ManualSnapshotBase): string =>
  JSON.stringify({
    version: 1,
    task_type: snapshot.task_type,
    channels: snapshot.channels.map((channel) => ({
      id: channel.id,
      type: channel.type,
      name: channel.name,
      hint: channel.hint,
      enabled: channel.enabled,
      updated_at: channel.updated_at,
      config_encrypted: channel.config_encrypted,
      content: canonicalContent(channel.content),
    })),
    target_local_date: snapshot.target_local_date,
    domain_count: snapshot.domain_count,
    skip_reason: snapshot.skip_reason,
    binding: snapshot.token_binding,
  })

const bytesToBase64Url = (bytes: Uint8Array): string =>
  bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

const computeConfirmToken = async (key: Uint8Array, payload: string): Promise<string> => {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(key),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signature = new Uint8Array(
    await crypto.subtle.sign('HMAC', cryptoKey, toArrayBuffer(utf8Encode(payload))),
  )
  return `v1.${bytesToBase64Url(signature)}`
}

const mapSnapshotErrorToTaskLogError = (
  error: ManualNotificationSnapshotError,
): TaskLogErrorCode => {
  switch (error) {
    case 'settings_corrupted':
      return 'settings_corrupted'
    case 'settings_unavailable':
      return 'settings_unavailable'
    case 'system_timezone_corrupted':
      return 'timezone_corrupted'
    case 'system_timezone_unavailable':
      return 'timezone_unavailable'
    case 'storage_error':
    case 'channel_not_found':
    case 'channel_disabled':
      return 'storage_error'
  }
}

/**
 * 手动触发通知服务（测试通知 / 域名到期提醒）：
 * - 预览只读：读取服务器已有渠道、设置、系统时区与域名数据，计算实际会发送的内容与
 *   不透明确认令牌；不写库、不发送、不创建任务、不触发任何后台任务；
 * - 执行必须携带预览令牌；服务器重算当前快照并与令牌常数时间比对，不一致返回
 *   confirmation_stale，不写任务也不发送；一致时先用 task_log.start 原子占位
 *   （唯一 request_id），占位成功后才可能在复核快照一致时外呼；
 * - 发送只针对显式选择且已启用、状态与快照一致的服务器渠道，每批至多 5 个有界并发，
 *   每批外呼前复核渠道快照与配置密钥并汇总每渠道的脱敏结果；发送前后不触碰
 *   notification_records 与自动提醒去重；
 * - 每次已确认执行都写入一条任务日志（跳过 / 无工作 / 成功 / 部分成功 / 失败），
 *   结算失败返回 result_unknown 并指向已占位记录，绝不重发或重试。
 */
export function createManualNotificationService(
  db: Database,
  options: ManualNotificationServiceOptions = {},
) {
  const now = options.now ?? (() => new Date())
  const runtime: TaskLogRuntime = options.runtime ?? 'node'
  const taskLogService = createTaskLogService(db, { now })
  const settingsStore = appSettings(db)
  const channelsRepo = notificationChannels(db)

  const loadSelectedChannels = async (
    channelIds: readonly number[],
  ): Promise<
    | { ok: true; value: NotificationChannelRecord[] }
    | { ok: false; error: 'channel_not_found' | 'channel_disabled' | 'storage_error' }
  > => {
    let records: NotificationChannelRecord[]
    try {
      records = await channelsRepo.getMany(channelIds)
    } catch {
      warnFixed(MANUAL_NOTIFICATION_READ_FAILURE_WARNING)
      return { ok: false, error: 'storage_error' }
    }
    // 批量读取必须与请求的规范化编号集合完全一致且顺序对应；缺失或错序都不继续。
    if (
      records.length !== channelIds.length ||
      records.some((record, index) => record.id !== channelIds[index])
    ) {
      return { ok: false, error: 'channel_not_found' }
    }
    for (const record of records) {
      if (!record.enabled) return { ok: false, error: 'channel_disabled' }
    }
    return { ok: true, value: records }
  }

  const pinChannel = (
    record: NotificationChannelRecord,
    content: NotificationContent | null,
  ): PinnedChannel => ({
    id: record.id,
    type: record.type,
    name: record.name,
    hint: record.hint,
    enabled: record.enabled,
    updated_at: record.updated_at,
    config_encrypted: record.config_encrypted,
    content,
  })

  type SigningKeyResult =
    | { ok: true; key: Uint8Array }
    | { ok: false; error: 'settings_corrupted' | 'settings_unavailable' | 'storage_error' }

  /**
   * 只读读取确认签名密钥：缺失 / 损坏按固定安全错误失败，绝不生成、覆盖或回退固定密钥；
   * 预览路径仅执行读取，不写 app_settings。
   */
  const readSigningKey = async (): Promise<SigningKeyResult> => {
    let keyResult: Awaited<ReturnType<typeof readNotificationConfigKey>>
    try {
      keyResult = await readNotificationConfigKey(db)
    } catch {
      warnFixed(MANUAL_NOTIFICATION_READ_FAILURE_WARNING)
      return { ok: false, error: 'storage_error' }
    }
    if (keyResult.ok) return { ok: true, key: keyResult.key }
    if (keyResult.reason === 'storage_error') {
      warnFixed(MANUAL_NOTIFICATION_READ_FAILURE_WARNING)
      return { ok: false, error: 'storage_error' }
    }
    if (keyResult.reason === 'not_found') {
      return { ok: false, error: 'settings_unavailable' }
    }
    return { ok: false, error: 'settings_corrupted' }
  }

  /**
   * 按渠道类型复用适配器的预算与格式适配预览内容；飞书按渠道实际是否配置签名选择
   * 等长签名占位，不生成、解密后也不返回任何凭据或签名。
   */
  const adaptPinnedChannels = async (
    channels: readonly PinnedChannel[],
    key: Uint8Array,
    taskType: ManualNotificationTaskType,
  ): Promise<{ ok: true; value: PinnedChannel[] } | { ok: false; error: 'storage_error' }> => {
    const eventType = taskType === 'manual_notification_test' ? 'test' : 'domain_expiry_digest'
    const adapted: PinnedChannel[] = []
    try {
      for (const channel of channels) {
        if (channel.content === null) {
          adapted.push(channel)
          continue
        }
        let feishuSigned = true
        if (channel.type === 'feishu') {
          const decrypted = await decryptNotificationConfig(channel.config_encrypted, key)
          if (decrypted.ok) {
            const parsed = parseTypedNotificationChannelConfig('feishu', decrypted.value)
            if (parsed.ok) {
              feishuSigned =
                parsed.value.type === 'feishu' && parsed.value.config.secret !== undefined
            }
          }
        }
        adapted.push({
          ...channel,
          content: adaptNotificationContentForPreview(channel.type, channel.content, {
            eventType,
            feishuSigned,
          }),
        })
      }
    } catch {
      warnFixed(MANUAL_NOTIFICATION_READ_FAILURE_WARNING)
      return { ok: false, error: 'storage_error' }
    }
    return { ok: true, value: adapted }
  }

  const signSnapshot = async (
    base: ManualSnapshotBase,
    key: Uint8Array,
  ): Promise<{ ok: true; token: string } | { ok: false; error: 'storage_error' }> => {
    try {
      return { ok: true, token: await computeConfirmToken(key, serializeSnapshot(base)) }
    } catch {
      warnFixed(MANUAL_NOTIFICATION_READ_FAILURE_WARNING)
      return { ok: false, error: 'storage_error' }
    }
  }

  const buildSnapshot = async (
    taskType: ManualNotificationTaskType,
    channelIds: readonly number[],
  ): Promise<BuildSnapshotResult> => {
    const channels = await loadSelectedChannels(channelIds)
    if (!channels.ok) return channels

    let base: ManualSnapshotBase
    if (taskType === 'manual_notification_test') {
      // 测试通知只读取站点链接（不影响总开关与时区）：总开关关闭或系统时区损坏仍可用。
      let raw: string | null
      try {
        raw = await settingsStore.get(NOTIFICATION_SETTINGS_KEY)
      } catch {
        warnFixed(MANUAL_NOTIFICATION_READ_FAILURE_WARNING)
        return { ok: false, error: 'settings_unavailable' }
      }
      let settings: NotificationSettings
      try {
        settings = parseStoredNotificationSettings(raw)
      } catch {
        return { ok: false, error: 'settings_corrupted' }
      }
      base = {
        task_type: taskType,
        channels: channels.value.map((record) =>
          pinChannel(record, notificationTestMessageContent(record.type, settings.siteUrl)),
        ),
        target_local_date: null,
        domain_count: null,
        skip_reason: null,
        token_binding: { kind: 'test' },
      }
    } else {
      // 通知设置与系统时区必须来自同一条 SELECT 快照，避免混搭两版配置。
      let systemRaw: string | null
      let notificationRaw: string | null
      try {
        ;[systemRaw, notificationRaw] = await settingsStore.getPair(
          SYSTEM_TIME_ZONE_KEY,
          NOTIFICATION_SETTINGS_KEY,
        )
      } catch {
        warnFixed(MANUAL_NOTIFICATION_READ_FAILURE_WARNING)
        return { ok: false, error: 'settings_unavailable' }
      }
      let settings: NotificationSettings
      try {
        settings = parseStoredNotificationSettings(notificationRaw)
      } catch {
        return { ok: false, error: 'settings_corrupted' }
      }
      const pinned = channels.value.map((record) => pinChannel(record, null))
      // 到期提醒只依赖通知总开关；categories.domains 仅用于关键操作通知，不参与绑定或检查。
      if (!settings.enabled) {
        base = {
          task_type: taskType,
          channels: pinned,
          target_local_date: null,
          domain_count: null,
          skip_reason: 'disabled',
          token_binding: {
            kind: 'digest',
            master_enabled: false,
            time_zone: null,
            due: null,
          },
        }
      } else {
        const zoneResult = resolveEffectiveTimeZoneFromRaw(systemRaw, notificationRaw)
        if (!zoneResult.ok) return { ok: false, error: zoneResult.error }
        const zone = zoneResult.value
        let currentMs: number
        try {
          currentMs = now().getTime()
        } catch {
          return { ok: false, error: 'storage_error' }
        }
        if (!Number.isFinite(currentMs)) return { ok: false, error: 'storage_error' }
        let today: string
        try {
          today = localDateAt(currentMs, zone)
        } catch {
          return { ok: false, error: 'system_timezone_unavailable' }
        }
        let due: DueExpiryDomain[]
        try {
          const candidates = await domains(db).listExpiryCandidates()
          due = selectDueExpiryDomains(candidates, today)
        } catch {
          warnFixed(MANUAL_NOTIFICATION_READ_FAILURE_WARNING)
          return { ok: false, error: 'storage_error' }
        }
        const dueBinding = due.map((row) => ({
          id: row.id,
          name: row.name,
          expires_on: row.expires_on,
          days_left: row.daysLeft,
        }))
        if (due.length === 0) {
          base = {
            task_type: taskType,
            channels: pinned,
            target_local_date: today,
            domain_count: 0,
            skip_reason: 'no_due_domains',
            token_binding: {
              kind: 'digest',
              master_enabled: true,
              time_zone: zoneKey(zone),
              due: [],
            },
          }
        } else {
          const content = domainExpiryDigestContent(due, settings.siteUrl)
          base = {
            task_type: taskType,
            channels: pinned.map((channel) => ({
              ...channel,
              content: cloneContent(content),
            })),
            target_local_date: today,
            domain_count: due.length,
            skip_reason: null,
            token_binding: {
              kind: 'digest',
              master_enabled: true,
              time_zone: zoneKey(zone),
              due: dueBinding,
            },
          }
        }
      }
    }

    const keyResult = await readSigningKey()
    if (!keyResult.ok) return keyResult
    const adapted = await adaptPinnedChannels(base.channels, keyResult.key, taskType)
    if (!adapted.ok) return adapted
    base = { ...base, channels: adapted.value }
    const signed = await signSnapshot(base, keyResult.key)
    if (!signed.ok) return signed
    return { ok: true, value: { ...base, confirm_token: signed.token } }
  }

  const finishWith = async (
    taskLogId: number,
    input: ManualFinishInput,
  ): Promise<
    | { ok: true; detail: TaskLogDetailDto }
    | { ok: false; error: 'result_unknown'; task_log_id: number }
  > => {
    let outcome: Awaited<ReturnType<typeof taskLogService.finish>>
    try {
      outcome = await taskLogService.finish(taskLogId, input)
    } catch {
      warnFixed(MANUAL_NOTIFICATION_SETTLEMENT_FAILURE_WARNING)
      return { ok: false, error: 'result_unknown', task_log_id: taskLogId }
    }
    if (!outcome.ok || !outcome.updated) {
      warnFixed(MANUAL_NOTIFICATION_SETTLEMENT_FAILURE_WARNING)
      return { ok: false, error: 'result_unknown', task_log_id: taskLogId }
    }
    const detail = await taskLogService.get(String(taskLogId))
    if (!detail.ok) {
      warnFixed(MANUAL_NOTIFICATION_SETTLEMENT_FAILURE_WARNING)
      return { ok: false, error: 'result_unknown', task_log_id: taskLogId }
    }
    return { ok: true, detail: detail.value }
  }

  /** 先结算任务日志，再按结算结果生成对外结果；结算失败统一返回 result_unknown。 */
  const settleTaskLog = async (
    taskLogId: number,
    input: ManualFinishInput,
    onFinished: (detail: TaskLogDetailDto) => ManualResult<ManualNotificationExecuteDto>,
  ): Promise<ManualResult<ManualNotificationExecuteDto>> => {
    const finished = await finishWith(taskLogId, input)
    if (!finished.ok) return manualFailure('result_unknown', { task_log_id: taskLogId })
    return onFinished(finished.detail)
  }

  const settleSuccess = (
    taskLogId: number,
    input: ManualFinishInput,
  ): Promise<ManualResult<ManualNotificationExecuteDto>> =>
    settleTaskLog(taskLogId, input, (detail) => ({
      ok: true,
      value: { task_log: detail, replayed: false },
    }))

  /**
   * 计算首次占位绑定的不透明意图标记：对规范化任务类型、升序渠道集合与确认令牌
   * 的版本化 JSON 做 SHA-256 并取 base64url，得到定长 43 字符、不可逆且不含原始
   * 令牌 / 密钥 / 消息 / 域名 / 渠道地址的摘要。确认令牌已覆盖完整确认快照，
   * 因此同一标记只在完全相同预览意图下相等。
   */
  const computeIntentMarker = async (
    taskType: ManualNotificationTaskType,
    channelIds: readonly number[],
    confirmToken: string,
  ): Promise<{ ok: true; marker: string } | { ok: false; error: 'storage_error' }> => {
    try {
      const payload = JSON.stringify({
        version: 1,
        task_type: taskType,
        channel_ids: channelIds,
        confirm_token: confirmToken,
      })
      const digest = await crypto.subtle.digest('SHA-256', toArrayBuffer(utf8Encode(payload)))
      const marker = bytesToBase64Url(new Uint8Array(digest))
      if (marker.length !== 43) return { ok: false, error: 'storage_error' }
      return { ok: true, marker }
    } catch {
      warnFixed(MANUAL_NOTIFICATION_START_FAILURE_WARNING)
      return { ok: false, error: 'storage_error' }
    }
  }

  const startPlaceholder = async (
    taskType: ManualNotificationTaskType,
    requestId: string,
    intentMarker: string,
  ): Promise<
    | { ok: true; id: number }
    | { ok: false; duplicate: true }
    | { ok: false; duplicate: false; error: 'invalid_input'; issues: ServiceIssues[] }
    | { ok: false; duplicate: false; error: 'storage_error' }
  > => {
    const result = await taskLogService.start(
      {
        task_type: taskType,
        trigger_source: 'manual',
        runtime,
        planned_at: null,
        request_id: requestId,
      },
      { request_intent: intentMarker },
    )
    if (result.ok) return { ok: true, id: result.id }
    if (result.error === 'duplicate_request') return { ok: false, duplicate: true }
    if (result.error === 'invalid_input') {
      return { ok: false, duplicate: false, error: 'invalid_input', issues: result.issues }
    }
    warnFixed(MANUAL_NOTIFICATION_START_FAILURE_WARNING)
    return { ok: false, duplicate: false, error: 'storage_error' }
  }

  const resolveDuplicate = async (
    taskType: ManualNotificationTaskType,
    requestId: string,
    intentMarker: string,
  ): Promise<ManualResult<ManualNotificationExecuteDto>> => {
    const lookup = await taskLogService.lookupByRequestIdWithIntent(requestId)
    if (!lookup.ok) {
      if (lookup.error === 'storage_error') return manualFailure('storage_error')
      return invalidInput(lookup.issues ?? [])
    }
    const existing = lookup.value
    if (existing === null) {
      // 唯一占位位于 30 天窗口之外或未来：无法证明同一意图，不重发也不回显其信息。
      return manualFailure('request_conflict')
    }
    if (
      existing.task_type !== taskType ||
      existing.request_intent === null ||
      !safeTokenEqual(existing.request_intent, intentMarker)
    ) {
      // 旧记录无标记或意图标记不一致：仅返回固定冲突，不暴露另一意图的详情或 ID。
      return manualFailure('request_conflict')
    }
    const { request_intent: requestIntent, ...detail } = existing
    void requestIntent
    if (existing.result === 'running') {
      return manualFailure('request_in_progress', { existing_task_log_id: detail.id })
    }
    if (existing.result === 'unknown') {
      return manualFailure('request_conflict', { existing_task_log_id: detail.id })
    }
    // 只有确切同意图的终态记录才可精确重放；标记已覆盖任务类型、渠道与确认快照。
    return { ok: true, value: { task_log: detail, replayed: true } }
  }

  const readDeliveryNow = (): string | null => {
    try {
      const current = now()
      const ms = current.getTime()
      if (!Number.isFinite(ms)) return null
      return new Date(ms).toISOString()
    } catch {
      return null
    }
  }

  type PinnedWithContent = PinnedChannel & { content: NotificationContent }

  const failedChannelResult = (
    channel: Pick<PinnedChannel, 'id' | 'type'>,
    errorCode: NotificationErrorCode,
  ): TaskLogChannelResult => ({
    channel_id: channel.id,
    type: channel.type,
    status: 'failed',
    error_code: errorCode,
  })

  const sendOne = async (
    taskLogId: number,
    pinned: PinnedChannel,
    content: NotificationContent,
    eventType: 'test' | 'domain_expiry_digest',
    deliveredNow: string,
    configKey: Uint8Array,
  ): Promise<TaskLogChannelResult> => {
    try {
      const result = await sendNotification({
        db,
        type: pinned.type,
        configEncrypted: pinned.config_encrypted,
        content,
        eventId: `manual-${taskLogId}-${pinned.id}`,
        eventType,
        createdAt: deliveredNow,
        now: deliveredNow,
        fetch: options.fetch,
        configKey,
      })
      if (result.ok) {
        return { channel_id: pinned.id, type: pinned.type, status: 'sent', error_code: null }
      }
      return failedChannelResult(pinned, result.error)
    } catch {
      warnFixed(MANUAL_NOTIFICATION_SEND_FAILURE_WARNING)
      return failedChannelResult(pinned, 'unknown')
    }
  }

  const isOrderedSubset = (
    loaded: readonly NotificationChannelRecord[],
    expected: readonly PinnedChannel[],
  ): boolean => {
    let cursor = 0
    for (const record of loaded) {
      while (cursor < expected.length && expected[cursor]?.id !== record.id) cursor += 1
      if (cursor >= expected.length) return false
      cursor += 1
    }
    return true
  }

  /**
   * 有界批次发送：每批最多 5 个渠道；批次开始时一次性批量复核渠道快照与当前配置密钥，
   * 只有字段仍与确认快照完全一致的渠道才会外呼。密钥仅在本请求内复用，不跨请求缓存。
   */
  const sendBatch = async (
    taskLogId: number,
    batch: readonly PinnedWithContent[],
    eventType: 'test' | 'domain_expiry_digest',
    deliveredNow: string,
  ): Promise<TaskLogChannelResult[]> => {
    let loaded: NotificationChannelRecord[]
    try {
      loaded = await channelsRepo.getMany(batch.map((channel) => channel.id))
    } catch {
      warnFixed(MANUAL_NOTIFICATION_READ_FAILURE_WARNING)
      return batch.map((channel) => failedChannelResult(channel, 'unknown'))
    }
    if (!isOrderedSubset(loaded, batch)) {
      // 批次读取出现乱序、重复或额外记录：整批按无效配置失败，绝不误发。
      return batch.map((channel) => failedChannelResult(channel, 'invalid_config'))
    }
    const currentById = new Map(loaded.map((record) => [record.id, record]))

    let keyResult: Awaited<ReturnType<typeof readNotificationConfigKey>>
    try {
      keyResult = await readNotificationConfigKey(db)
    } catch {
      keyResult = { ok: false, reason: 'storage_error' }
    }
    if (!keyResult.ok) {
      if (keyResult.reason === 'storage_error') {
        warnFixed(MANUAL_NOTIFICATION_READ_FAILURE_WARNING)
      }
      const errorCode: NotificationErrorCode =
        keyResult.reason === 'not_found' ? 'invalid_config' : 'unknown'
      return batch.map((channel) => failedChannelResult(channel, errorCode))
    }
    const configKey = keyResult.key

    const results: TaskLogChannelResult[] = batch.map((channel) =>
      failedChannelResult(channel, 'unknown'),
    )
    const valid: { index: number; channel: PinnedWithContent }[] = []
    batch.forEach((channel, index) => {
      const current = currentById.get(channel.id)
      if (
        current === undefined ||
        !current.enabled ||
        current.type !== channel.type ||
        current.name !== channel.name ||
        current.hint !== channel.hint ||
        current.updated_at !== channel.updated_at ||
        current.config_encrypted !== channel.config_encrypted
      ) {
        // 复核快照与发送前渠道状态不一致：不向该渠道外呼，也不冒充已发送。
        results[index] = failedChannelResult(channel, 'invalid_config')
      } else {
        valid.push({ index, channel })
      }
    })
    await Promise.all(
      valid.map(async ({ index, channel }) => {
        results[index] = await sendOne(
          taskLogId,
          channel,
          channel.content,
          eventType,
          deliveredNow,
          configKey,
        )
      }),
    )
    return results
  }

  const sendChannels = async (
    taskLogId: number,
    snapshot: ManualSnapshot,
    sendableChannels: readonly PinnedWithContent[],
  ): Promise<TaskLogChannelResult[]> => {
    const eventType =
      snapshot.task_type === 'manual_notification_test' ? 'test' : 'domain_expiry_digest'
    const deliveredNow = readDeliveryNow()
    if (deliveredNow === null) {
      warnFixed(MANUAL_NOTIFICATION_SEND_FAILURE_WARNING)
      return sendableChannels.map((channel) => failedChannelResult(channel, 'unknown'))
    }
    const results: TaskLogChannelResult[] = []
    for (
      let offset = 0;
      offset < sendableChannels.length;
      offset += MANUAL_NOTIFICATION_MAX_CONCURRENCY
    ) {
      const batch = sendableChannels.slice(offset, offset + MANUAL_NOTIFICATION_MAX_CONCURRENCY)
      const batchResults = await sendBatch(taskLogId, batch, eventType, deliveredNow)
      results.push(...batchResults)
    }
    return results
  }

  const executeAfterStart = async (
    taskLogId: number,
    taskType: ManualNotificationTaskType,
    channelIds: readonly number[],
    confirmedSnapshot: ManualSnapshot,
  ): Promise<ManualResult<ManualNotificationExecuteDto>> => {
    const refreshed = await buildSnapshot(taskType, channelIds)
    if (!refreshed.ok) {
      const errorCode = mapSnapshotErrorToTaskLogError(refreshed.error)
      const isStale =
        refreshed.error === 'channel_not_found' || refreshed.error === 'channel_disabled'
      return settleTaskLog(
        taskLogId,
        {
          task_type: taskType,
          result: 'failed',
          error_code: isStale ? 'invalid_config' : errorCode,
        },
        () =>
          manualFailure(isStale ? 'confirmation_stale' : refreshed.error, {
            task_log_id: taskLogId,
          }),
      )
    }
    const snapshot = refreshed.value
    if (!safeTokenEqual(confirmedSnapshot.confirm_token, snapshot.confirm_token)) {
      // 占位后复核发现确认时的状态已变化（跨午夜 / 时区 / 内容 / 渠道 / 目标）：不发送。
      return settleTaskLog(
        taskLogId,
        { task_type: taskType, result: 'failed', error_code: 'invalid_config' },
        () => manualFailure('confirmation_stale', { task_log_id: taskLogId }),
      )
    }

    if (snapshot.skip_reason === 'disabled') {
      return settleSuccess(taskLogId, {
        task_type: taskType,
        result: 'skipped',
        reason_code: 'disabled',
      })
    }
    if (snapshot.skip_reason === 'no_due_domains') {
      return settleSuccess(taskLogId, {
        task_type: taskType,
        result: 'no_work',
        reason_code: 'no_due_domains',
        target_local_date: snapshot.target_local_date,
        domain_count: 0,
      })
    }

    const sendableChannels = snapshot.channels.filter(
      (channel): channel is PinnedWithContent => channel.enabled && channel.content !== null,
    )
    if (sendableChannels.length !== snapshot.channels.length || sendableChannels.length === 0) {
      return settleTaskLog(
        taskLogId,
        { task_type: taskType, result: 'failed', error_code: 'invalid_config' },
        () => manualFailure('confirmation_stale', { task_log_id: taskLogId }),
      )
    }

    const channels = await sendChannels(taskLogId, snapshot, sendableChannels)
    const failedChannels = channels.filter((channel) => channel.status === 'failed')
    const sentCount = channels.length - failedChannels.length
    const isDigest = taskType === 'manual_domain_expiry_reminder'
    const result = failedChannels.length === 0 ? 'success' : sentCount === 0 ? 'failed' : 'partial'
    const errorCode: NotificationErrorCode | null =
      result === 'failed' ? (failedChannels[0]?.error_code ?? 'unknown') : null
    return settleSuccess(taskLogId, {
      task_type: taskType,
      result,
      error_code: errorCode,
      channels,
      ...(isDigest
        ? {
            target_local_date: snapshot.target_local_date,
            domain_count: snapshot.domain_count,
          }
        : {}),
    })
  }

  const preview = async (body: unknown): Promise<ManualResult<ManualNotificationPreviewDto>> => {
    const parsed = manualNotificationPreviewRequestSchema.safeParse(body)
    if (!parsed.success) return invalidInput(taskLogIssues(parsed.error))
    const channelIds = [...parsed.data.channel_ids].sort((first, second) => first - second)
    const built = await buildSnapshot(parsed.data.task_type, channelIds)
    if (!built.ok) return manualFailure(built.error)
    const snapshot = built.value
    return {
      ok: true,
      value: {
        task_type: snapshot.task_type,
        channel_ids: channelIds,
        channels: snapshot.channels.map((channel) => ({
          id: channel.id,
          type: channel.type,
          name: channel.name,
          hint: channel.hint,
          content: channel.content === null ? null : cloneContent(channel.content),
        })),
        target_local_date: snapshot.target_local_date,
        domain_count: snapshot.domain_count,
        skip_reason: snapshot.skip_reason,
        confirm_token: snapshot.confirm_token,
      },
    }
  }

  const execute = async (body: unknown): Promise<ManualResult<ManualNotificationExecuteDto>> => {
    const parsed = manualNotificationExecuteRequestSchema.safeParse(body)
    if (!parsed.success) return invalidInput(taskLogIssues(parsed.error))
    const { task_type: taskType, request_id: requestId, confirm_token: confirmToken } = parsed.data
    const channelIds = [...parsed.data.channel_ids].sort((first, second) => first - second)

    const verified = await buildSnapshot(taskType, channelIds)
    if (!verified.ok) {
      if (verified.error === 'channel_not_found' || verified.error === 'channel_disabled') {
        // 渠道已删除或禁用：预览条件已变，要求刷新确认；不写任务也不发送。
        return manualFailure('confirmation_stale')
      }
      const markerResult = await computeIntentMarker(taskType, channelIds, confirmToken)
      if (!markerResult.ok) return manualFailure('storage_error')
      const started = await startPlaceholder(taskType, requestId, markerResult.marker)
      if (!started.ok) {
        if (started.duplicate) return resolveDuplicate(taskType, requestId, markerResult.marker)
        if (started.error === 'invalid_input') return invalidInput(started.issues)
        return manualFailure('storage_error')
      }
      return settleTaskLog(
        started.id,
        {
          task_type: taskType,
          result: 'failed',
          error_code: mapSnapshotErrorToTaskLogError(verified.error),
        },
        () => manualFailure(verified.error, { task_log_id: started.id }),
      )
    }
    if (!safeTokenEqual(confirmToken, verified.value.confirm_token)) {
      return manualFailure('confirmation_stale')
    }
    const markerResult = await computeIntentMarker(
      taskType,
      channelIds,
      verified.value.confirm_token,
    )
    if (!markerResult.ok) return manualFailure('storage_error')

    const started = await startPlaceholder(taskType, requestId, markerResult.marker)
    if (!started.ok) {
      if (started.duplicate) return resolveDuplicate(taskType, requestId, markerResult.marker)
      if (started.error === 'invalid_input') return invalidInput(started.issues)
      return manualFailure('storage_error')
    }
    return executeAfterStart(started.id, taskType, channelIds, verified.value)
  }

  const lookup = async (requestId: unknown): Promise<ManualResult<TaskLogDetailDto>> => {
    const lookupResult = await taskLogService.lookupByRequestId(requestId)
    if (!lookupResult.ok) {
      if (lookupResult.error === 'storage_error') return manualFailure('storage_error')
      const issues = (lookupResult.issues ?? []).map((issue) =>
        issue.path === '' ? { ...issue, path: 'request_id' } : issue,
      )
      return invalidInput(issues)
    }
    if (lookupResult.value === null) return manualFailure('not_found')
    return { ok: true, value: lookupResult.value }
  }

  return {
    /** 只读预览：校验显式渠道并返回实际将发送内容与确认令牌；不写库、不发送。 */
    preview,
    /** 执行已确认的手动通知：先占位，再复核并发送；同一 request_id 不重复外呼。 */
    execute,
    /** 按手动请求 ID 查回最近 30 天内的本次任务状态（不返回请求 ID 本身）。 */
    lookup,
  }
}
