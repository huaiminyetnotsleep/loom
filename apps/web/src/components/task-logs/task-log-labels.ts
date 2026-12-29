import { NOTIFICATION_CHANNEL_TYPE_LABELS } from '@loom/contracts/notifications'
import type {
  TaskLogChannelResult,
  TaskLogChannelStatus,
  TaskLogErrorCode,
  TaskLogReasonCode,
  TaskLogResult,
  TaskLogRuntime,
  TaskLogStepName,
  TaskLogTaskType,
  TaskLogTriggerSource,
} from '@loom/contracts/task-logs'

export const TASK_TYPE_LABELS: Record<TaskLogTaskType, string> = {
  notification_tick: '通知任务',
  cleanup: '数据清理',
  manual_notification_test: '测试通知',
  manual_domain_expiry_reminder: '域名到期提醒',
}

export const TRIGGER_SOURCE_LABELS: Record<TaskLogTriggerSource, string> = {
  schedule: '定时',
  manual: '手动',
  startup: '服务启动',
}

export const RUNTIME_LABELS: Record<TaskLogRuntime, string> = {
  node: 'Node',
  worker: 'Worker',
}

export const RESULT_LABELS: Record<TaskLogResult, string> = {
  running: '执行中',
  success: '成功',
  no_work: '无待办',
  skipped: '已跳过',
  partial: '部分失败或未完成',
  failed: '失败',
  unknown: '结果未知',
}

export const ERROR_CODE_LABELS: Record<TaskLogErrorCode, string> = {
  invalid_config: '通知配置无效',
  rejected: '渠道拒绝了发送请求',
  rate_limited: '发送被限流',
  timeout: '发送请求超时',
  network: '网络异常',
  http_error: '渠道返回错误响应',
  unknown: '发送失败，原因未知',
  settings_corrupted: '通知设置已损坏',
  settings_unavailable: '通知设置暂时不可用',
  timezone_corrupted: '系统时区设置已损坏',
  timezone_unavailable: '系统时区暂时不可用',
  storage_error: '存储服务异常',
}

export const REASON_CODE_LABELS: Record<TaskLogReasonCode, string> = {
  disabled: '通知功能已关闭',
  too_late: '已超过可提醒时段',
  already_reminded: '当天已提醒过',
  no_due_domains: '没有到期的域名',
  no_enabled_channels: '没有启用的通知渠道',
}

export const STEP_NAME_LABELS: Record<TaskLogStepName, string> = {
  expiry_scan: '到期扫描',
  release_stuck: '卡住恢复',
  dispatch: '通知派发',
  operation_log_cleanup: '操作日志清理',
  notification_record_cleanup: '通知记录清理',
  task_log_cleanup: '任务日志清理',
}

export const CHANNEL_STATUS_LABELS: Record<TaskLogChannelStatus, string> = {
  sent: '已发送',
  failed: '发送失败',
}

export const taskTypeLabel = (type: TaskLogTaskType): string => TASK_TYPE_LABELS[type]

export const triggerSourceLabel = (source: TaskLogTriggerSource): string =>
  TRIGGER_SOURCE_LABELS[source]

export const runtimeLabel = (runtime: TaskLogRuntime): string => RUNTIME_LABELS[runtime]

export const taskLogErrorLabel = (code: TaskLogErrorCode | null | undefined): string | null =>
  code === null || code === undefined ? null : ERROR_CODE_LABELS[code]

export const taskLogReasonLabel = (code: TaskLogReasonCode | null | undefined): string | null =>
  code === null || code === undefined ? null : REASON_CODE_LABELS[code]

export const taskLogStepLabel = (name: TaskLogStepName): string => STEP_NAME_LABELS[name]

export const channelTypeLabel = (channel: Pick<TaskLogChannelResult, 'type'>): string =>
  NOTIFICATION_CHANNEL_TYPE_LABELS[channel.type]

export const channelStatusLabel = (status: TaskLogChannelStatus): string =>
  CHANNEL_STATUS_LABELS[status]

/** 列表/卡片详情按钮的无障碍名称：包含任务名称与编号，保证多行同名任务也可区分。 */
export function taskLogDetailButtonLabel(log: { id: number; task_type: TaskLogTaskType }): string {
  return `查看${taskTypeLabel(log.task_type)} #${log.id} 详情`
}
