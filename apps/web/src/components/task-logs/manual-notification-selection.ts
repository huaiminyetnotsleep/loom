import type { NotificationChannelDto } from '@loom/contracts/notifications'
import type {
  ManualNotificationPreviewDto,
  ManualNotificationSkipReason,
  ManualNotificationTaskType,
} from '@loom/contracts/task-logs'
import { TASK_TYPE_LABELS } from './task-log-labels'
/** 安全默认值：手动触发默认只选中不会真实影响自动提醒计划的测试通知。 */
export const DEFAULT_MANUAL_TASK_TYPE: ManualNotificationTaskType = 'manual_notification_test'

export interface ManualTaskTypeOption {
  value: ManualNotificationTaskType
  label: string
  description: string
}

/** 仅提供两种手动类型；顺序固定为测试通知在前。 */
export const MANUAL_TASK_TYPE_OPTIONS: readonly ManualTaskTypeOption[] = [
  {
    value: 'manual_notification_test',
    label: TASK_TYPE_LABELS.manual_notification_test,
    description:
      '向所选已启用渠道发送一条固定测试消息，用于验证渠道是否可用。允许在通知总开关关闭时使用。',
  },
  {
    value: 'manual_domain_expiry_reminder',
    label: TASK_TYPE_LABELS.manual_domain_expiry_reminder,
    description:
      '按系统时区统计今天命中的到期域名，向所选已启用渠道发送汇总。仅受通知总开关控制，不使用关键操作分类。',
  },
]

export const MANUAL_NOTIFICATION_INDEPENDENCE_NOTE =
  '手动触发不会改变自动提醒计划；不同主动操作可能重复发送。'

/** 规范化渠道编号：去重并升序排列。 */
export function sortManualChannelIds(ids: readonly number[]): number[] {
  return [...new Set(ids)].sort((first, second) => first - second)
}

/** 单个渠道勾选/取消后的规范化列表。 */
export function toggleManualChannelId(
  selectedIds: readonly number[],
  channelId: number,
  checked: boolean,
): number[] {
  if (!checked) return sortManualChannelIds(selectedIds.filter((id) => id !== channelId))
  return sortManualChannelIds([...selectedIds, channelId])
}

/** 所有当前已启用的渠道编号（升序）；停用渠道永不被选入。 */
export function selectAllEnabledChannelIds(channels: readonly NotificationChannelDto[]): number[] {
  return sortManualChannelIds(
    channels.filter((channel) => channel.enabled).map((channel) => channel.id),
  )
}

export function areAllEnabledChannelsSelected(
  selectedIds: readonly number[],
  channels: readonly NotificationChannelDto[],
): boolean {
  const enabled = selectAllEnabledChannelIds(channels)
  if (enabled.length === 0) return false
  const selected = new Set(selectedIds)
  return enabled.length === selected.size && enabled.every((id) => selected.has(id))
}

export interface ChannelSelectionPruneResult {
  ids: number[]
  changed: boolean
}

/**
 * 只保留仍然存在且启用的已选渠道；绝不自动加入新渠道或已启用的后台新增渠道。
 */
export function pruneSelectedChannelIds(
  selectedIds: readonly number[],
  channels: readonly NotificationChannelDto[],
): ChannelSelectionPruneResult {
  const byId = new Map(channels.map((channel) => [channel.id, channel]))
  const kept = selectedIds.filter((id) => byId.get(id)?.enabled === true)
  const ids = sortManualChannelIds(kept)
  const previous = sortManualChannelIds(selectedIds)
  const changed = ids.length !== previous.length || ids.some((id, index) => id !== previous[index])
  return { ids, changed }
}

/** 单个渠道的稳定内容指纹：名称、类型、掩码、启停与更新时间任一变化都会被识别。 */
export function manualChannelRowSignature(channel: NotificationChannelDto): string {
  return JSON.stringify([
    channel.id,
    channel.type,
    channel.name,
    channel.hint,
    channel.enabled,
    channel.updatedAt,
  ])
}

export interface BackgroundChannelChange {
  /** 已选渠道中是否有任何一个在后台被删除、停用或修改。 */
  changed: boolean
}

/**
 * 对比前后两次渠道列表，只判断已明确选择的渠道是否发生后台变更；
 * 后台新增未选择的渠道不影响已有预览，也绝不会被静默选入。
 */
export function detectBackgroundChannelChange(
  previousChannels: readonly NotificationChannelDto[] | null,
  currentChannels: readonly NotificationChannelDto[],
  selectedIds: readonly number[],
): BackgroundChannelChange {
  if (previousChannels === null || selectedIds.length === 0) return { changed: false }
  const previousById = new Map(previousChannels.map((channel) => [channel.id, channel]))
  const currentById = new Map(currentChannels.map((channel) => [channel.id, channel]))
  for (const id of selectedIds) {
    const before = previousById.get(id)
    if (before === undefined) continue
    const after = currentById.get(id)
    if (after === undefined || !after.enabled) return { changed: true }
    if (manualChannelRowSignature(before) !== manualChannelRowSignature(after)) {
      return { changed: true }
    }
  }
  return { changed: false }
}

/** 预览响应是否严格对应当前显式选择的任务类型与完整渠道编号列表。 */
export function isPreviewForSelection(
  preview: ManualNotificationPreviewDto | null,
  taskType: ManualNotificationTaskType,
  selectedIds: readonly number[],
): boolean {
  if (preview === null) return false
  if (preview.task_type !== taskType) return false
  const expected = sortManualChannelIds(selectedIds)
  if (preview.channel_ids.length !== expected.length) return false
  return preview.channel_ids.every((id, index) => id === expected[index])
}

/** 预览中当前活跃渠道：保持先前选择，否则退回第一个有内容的渠道。 */
export function resolvePreviewChannel(
  preview: ManualNotificationPreviewDto,
  activeChannelId: number | null,
) {
  if (activeChannelId !== null) {
    const match = preview.channels.find((channel) => channel.id === activeChannelId)
    if (match !== undefined) return match
  }
  return preview.channels.find((channel) => channel.content !== null) ?? preview.channels[0] ?? null
}

export interface ManualSkipExplanation {
  title: string
  description: string
  /** 确认后实际会写入的任务日志结果说明。 */
  logOutcome: string
}

export function explainManualSkipReason(
  skipReason: ManualNotificationSkipReason,
  targetLocalDate: string | null,
): ManualSkipExplanation {
  if (skipReason === 'disabled') {
    return {
      title: '通知总开关已关闭，当前不会实际发送',
      description: '到期提醒受通知总开关控制；本次不会调用任何渠道。',
      logOutcome: '确认后只会记录一条「已跳过」任务日志，不发送任何消息。',
    }
  }
  return {
    title: '今天没有命中的到期域名，当前不会实际发送',
    description:
      targetLocalDate === null
        ? '按系统时区的今天没有命中的到期域名。'
        : `目标当地日期 ${targetLocalDate} 没有命中的到期域名。`,
    logOutcome: '本次不会调用任何渠道；确认后只会记录一条「无待办」任务日志。',
  }
}
