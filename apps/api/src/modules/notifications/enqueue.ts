import {
  NOTIFICATION_CHANNEL_TYPE_LABELS,
  type NotificationChannelType,
  type NotificationContent,
  type NotificationEventType,
  type NotificationSettings,
} from '@loom/contracts/notifications'
import { toHex } from '@loom/contracts/auth'
import type {
  OperationLogBrowser,
  OperationLogDeviceType,
  OperationLogEvent,
  OperationLogOperatingSystem,
} from '@loom/contracts/operation-logs'
import type { Database } from '@loom/database/domains'
import { notificationChannels, notificationRecords } from '@loom/database/notifications'
import type { OperationLogRecordedListener } from '../operation-logs/service.js'
import { notificationContentWithSiteLink } from './content.js'

/** 关键操作通知的统一标题（操作日志事件与通知渠道变更共用）。 */
export const OPERATION_NOTIFICATION_TITLE = 'Loom 关键操作'

/** 生成指定字节数的随机小写十六进制串，用于测试消息 id 与渠道变更事件键后缀。 */
export const randomHex = (byteLength: number): string =>
  toHex(crypto.getRandomValues(new Uint8Array(byteLength)))

const DEVICE_TYPE_LABELS: Record<OperationLogDeviceType, string> = {
  desktop: '桌面',
  mobile: '手机',
  tablet: '平板',
  bot: '机器人',
  other: '其他设备',
}

const BROWSER_LABELS: Record<OperationLogBrowser, string> = {
  chrome: 'Chrome',
  edge: 'Edge',
  firefox: 'Firefox',
  safari: 'Safari',
  opera: 'Opera',
  samsung: 'Samsung Internet',
  other: '其他浏览器',
}

const OS_LABELS: Record<OperationLogOperatingSystem, string> = {
  windows: 'Windows',
  macos: 'macOS',
  linux: 'Linux',
  ios: 'iOS',
  android: 'Android',
  chromeos: 'ChromeOS',
  other: '其他系统',
}

type NotificationCategory = keyof NotificationSettings['categories']

interface NotifiableOperation {
  category: NotificationCategory
  line: string
}

type ToggleDirection = 'enabled' | 'disabled' | null

const toggleDirectionOf = (changedFields: readonly string[] | null): ToggleDirection => {
  if (changedFields === null) return null
  if (changedFields.includes('is_active:enabled')) return 'enabled'
  if (changedFields.includes('is_active:disabled')) return 'disabled'
  return null
}

const toggleStateText = (direction: ToggleDirection): string => {
  if (direction === 'enabled') return '已启用'
  if (direction === 'disabled') return '已停用'
  return '切换了启用状态'
}

const clientSummary = (event: OperationLogEvent): string | null => {
  const parts: string[] = []
  if (event.client_ip !== null) parts.push(`IP ${event.client_ip}`)
  const device: string[] = []
  if (event.device_type !== null) device.push(DEVICE_TYPE_LABELS[event.device_type])
  if (event.os !== null) device.push(OS_LABELS[event.os])
  if (event.browser !== null) device.push(BROWSER_LABELS[event.browser])
  if (device.length > 0) parts.push(device.join(' · '))
  return parts.length > 0 ? parts.join('，') : null
}

const authLine = (base: string, event: OperationLogEvent): string => {
  const summary = clientSummary(event)
  return summary === null ? base : `${base}（${summary}）`
}

const setAccountsLine = (event: OperationLogEvent): string | null => {
  if (event.object_name === null) return null
  let added = 0
  let removed = 0
  for (const target of event.targets ?? []) {
    if (target.type !== 'account' || !('change' in target)) continue
    if (target.change === 'added') added += 1
    else removed += 1
  }
  const changes: string[] = []
  if (added > 0) changes.push(`新增 ${added} 个账号`)
  if (removed > 0) changes.push(`移除 ${removed} 个账号`)
  const detail = changes.length > 0 ? `（${changes.join('，')}）` : ''
  return `站点「${event.object_name}」账号名单变更${detail}`
}

/**
 * 按产品口径筛出需要即时通知的操作并拼好一行文字：
 * 成功操作里只通知登录成功 / 首次设置密码、新建 / 删除 / 批量删除、启停、
 * 站点账号名单变更（含部分完成，行尾标注）；编辑（update）、退出登录、
 * 其他失败或部分完成结果不通知。
 * 文字只取事件里允许保留的字段（名称快照、编号、数量、启停方向与客户端摘要），
 * 不包含任何字段值、邮箱、登录名、备注或配置内容。
 */
const notifiableOperation = (event: OperationLogEvent): NotifiableOperation | null => {
  const partialSetAccounts =
    event.result === 'partial' && event.module === 'sites' && event.action === 'set_accounts'
  if (event.result !== 'success' && !partialSetAccounts) return null
  switch (event.module) {
    case 'auth':
      if (event.action === 'setup')
        return { category: 'auth', line: authLine('首次设置密码', event) }
      if (event.action === 'login') return { category: 'auth', line: authLine('登录成功', event) }
      return null

    case 'domains': {
      if (event.action === 'create' || event.action === 'delete') {
        if (event.object_name === null) return null
        return {
          category: 'domains',
          line:
            event.action === 'create'
              ? `新建域名 ${event.object_name}`
              : `删除域名 ${event.object_name}`,
        }
      }
      if (event.action === 'batch_delete') {
        if (event.targets === null) return null
        return { category: 'domains', line: `批量删除 ${event.targets.length} 个域名` }
      }
      return null
    }

    case 'sites': {
      if (event.action === 'batch_delete') {
        if (event.targets === null) return null
        return { category: 'sites', line: `批量删除 ${event.targets.length} 个站点` }
      }
      if (event.object_name === null) return null
      if (event.action === 'create')
        return { category: 'sites', line: `新建站点「${event.object_name}」` }
      if (event.action === 'delete')
        return { category: 'sites', line: `删除站点「${event.object_name}」` }
      if (event.action === 'toggle_active') {
        const direction = toggleDirectionOf(event.changed_fields)
        return {
          category: 'sites',
          line: `站点「${event.object_name}」${toggleStateText(direction)}`,
        }
      }
      if (event.action === 'set_accounts') {
        const base = setAccountsLine(event)
        if (base === null) return null
        return {
          category: 'sites',
          line: event.result === 'partial' ? `${base}（部分完成）` : base,
        }
      }
      return null
    }

    case 'accounts': {
      if (event.object_id === null) return null
      if (event.action === 'create')
        return { category: 'accounts', line: `新建账号 #${event.object_id}` }
      if (event.action === 'delete')
        return { category: 'accounts', line: `删除账号 #${event.object_id}` }
      if (event.action === 'toggle_active') {
        const direction = toggleDirectionOf(event.changed_fields)
        return {
          category: 'accounts',
          line: `账号 #${event.object_id} ${toggleStateText(direction)}`,
        }
      }
      return null
    }
  }
}

/** 入队明细：启用渠道数用于区分「没有启用渠道」与入队时的并发冲突，不改写入语义。 */
export interface EnqueueToEnabledChannelsOutcome {
  enabledChannels: number
  inserted: number
}

/**
 * 给当前全部启用渠道各插一条待发送记录并返回启用渠道数与实际插入条数；
 * 没有启用渠道时不调用写入。
 */
export const enqueueToEnabledChannelsWithOutcome = async (
  db: Database,
  eventType: NotificationEventType,
  eventKey: string,
  payload: NotificationContent,
  nowIso: string,
): Promise<EnqueueToEnabledChannelsOutcome> => {
  const channels = await notificationChannels(db).listEnabled()
  if (channels.length === 0) return { enabledChannels: 0, inserted: 0 }
  const inserted = await notificationRecords(db).insertMany(
    channels.map((channel) => ({
      channel_id: channel.id,
      event_type: eventType,
      event_key: eventKey,
      payload,
      next_attempt_at: nowIso,
      created_at: nowIso,
      updated_at: nowIso,
    })),
  )
  return { enabledChannels: channels.length, inserted: inserted.length }
}

/** 给当前全部启用渠道各插一条待发送记录并返回插入条数；没有启用渠道时不调用写入。 */
export const enqueueToEnabledChannels = async (
  db: Database,
  eventType: NotificationEventType,
  eventKey: string,
  payload: NotificationContent,
  nowIso: string,
): Promise<number> => {
  const outcome = await enqueueToEnabledChannelsWithOutcome(
    db,
    eventType,
    eventKey,
    payload,
    nowIso,
  )
  return outcome.inserted
}

export interface OperationLogNotifierOptions {
  now?: () => Date
  readSettings: () => Promise<NotificationSettings>
}

/**
 * 操作日志记录成功后的通知入队回调：先按操作类型筛选，再读设置看总开关与分类开关；
 * 不需要通知的操作不读取设置。出错不在这里吞掉——由操作日志服务统一捕获并输出固定告警，
 * 不影响业务请求。
 */
export function createOperationLogNotifier(
  db: Database,
  options: OperationLogNotifierOptions,
): OperationLogRecordedListener {
  const now = options.now ?? (() => new Date())
  return async (record) => {
    const operation = notifiableOperation(record.event)
    if (operation === null) return
    const settings = await options.readSettings()
    if (!settings.enabled || !settings.categories[operation.category]) return
    const nowIso = now().toISOString()
    await enqueueToEnabledChannels(
      db,
      'operation',
      `op:${record.id}`,
      notificationContentWithSiteLink(
        OPERATION_NOTIFICATION_TITLE,
        [operation.line],
        settings.siteUrl,
      ),
      nowIso,
    )
  }
}

export type ChannelChangeNotification =
  | { action: 'create'; channelId: number; name: string; type: NotificationChannelType }
  | {
      action: 'update'
      channelId: number
      name: string
      renamed: boolean
      configChanged: boolean
      enabledChange: 'enabled' | 'disabled' | null
    }
  | { action: 'delete'; channelId: number; name: string }

const channelChangeLine = (change: ChannelChangeNotification): string => {
  switch (change.action) {
    case 'create':
      return `新建通知渠道「${change.name}」(${NOTIFICATION_CHANNEL_TYPE_LABELS[change.type]})`
    case 'update': {
      const changes: string[] = []
      if (change.renamed) changes.push('改名')
      if (change.configChanged) changes.push('更换配置')
      if (change.enabledChange === 'enabled') changes.push('启用')
      if (change.enabledChange === 'disabled') changes.push('停用')
      return changes.length > 0
        ? `通知渠道「${change.name}」已更新（${changes.join('、')}）`
        : `通知渠道「${change.name}」已更新`
    }
    case 'delete':
      return `删除通知渠道「${change.name}」`
  }
}

/**
 * 通知渠道新建 / 更新 / 删除成功后的直接入队（不经过操作日志）：只看总开关，
 * 不看分类开关；文字不含任何配置内容。调用方负责捕获异常并告警。
 */
export async function enqueueChannelChange(
  db: Database,
  settings: NotificationSettings,
  change: ChannelChangeNotification,
  current: Date,
): Promise<void> {
  if (!settings.enabled) return
  const nowIso = current.toISOString()
  await enqueueToEnabledChannels(
    db,
    'operation',
    `channel-change:${change.action}:${change.channelId}:${current.getTime()}-${randomHex(4)}`,
    notificationContentWithSiteLink(
      OPERATION_NOTIFICATION_TITLE,
      [channelChangeLine(change)],
      settings.siteUrl,
    ),
    nowIso,
  )
}
