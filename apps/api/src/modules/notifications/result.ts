import type { NotificationErrorCode } from '@loom/contracts/notifications'

export type NotificationSendResult =
  | { ok: true }
  | { ok: false; retryable: boolean; error: NotificationErrorCode; retryAfterMs?: number }

export const failure = (
  error: NotificationErrorCode,
  retryable: boolean,
  retryAfterMs?: number,
): NotificationSendResult =>
  retryAfterMs === undefined
    ? { ok: false, retryable, error }
    : { ok: false, retryable, error, retryAfterMs }
