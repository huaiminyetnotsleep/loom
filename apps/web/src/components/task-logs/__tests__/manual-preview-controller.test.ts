import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ManualNotificationPreviewDto,
  ManualNotificationPreviewRequest,
} from '@loom/contracts/task-logs'
import { ApiError } from '@/api/client'
import { InvalidTaskLogResponseError, type ManualNotificationRequestOptions } from '@/api/task-logs'
import { createManualPreviewController } from '../manual-preview-controller'
import { deferred, makeManualPreview as makePreview } from './fixtures'

const TOKEN = `v1.${'B'.repeat(43)}`

type PreviewMock = ReturnType<
  typeof vi.fn<
    (
      input: ManualNotificationPreviewRequest,
      options?: ManualNotificationRequestOptions,
    ) => Promise<ManualNotificationPreviewDto>
  >
>

let previewMock: PreviewMock
let auth: { epoch: number; isAuthenticated: boolean }
let onChannelsInvalid: ReturnType<typeof vi.fn>
let controller: ReturnType<typeof createManualPreviewController>

async function resolveMicrotasks() {
  for (let index = 0; index < 10; index += 1) await Promise.resolve()
}

beforeEach(() => {
  vi.useFakeTimers()
  auth = { epoch: 1, isAuthenticated: true }
  previewMock = vi.fn()
  onChannelsInvalid = vi.fn()
  controller = createManualPreviewController({
    preview: previewMock,
    getAuth: () => auth,
    onChannelsInvalid,
    debounceMs: 400,
    timeoutMs: 15_000,
  })
})

afterEach(() => {
  controller.dispose()
  vi.useRealTimers()
})

describe('manual preview controller debounce and explicit preview', () => {
  it('auto-previews after debounce for sorted explicit ids and exposes ready preview with token', async () => {
    previewMock.mockResolvedValue(makePreview([1, 2]))
    const states: string[] = []
    controller.subscribe(() => states.push(controller.getSnapshot().status))

    controller.setInput('manual_notification_test', [2, 1], { auto: true })
    expect(controller.getSnapshot()).toMatchObject({ status: 'debouncing', preview: null })
    await vi.advanceTimersByTimeAsync(399)
    expect(previewMock).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(previewMock).toHaveBeenCalledTimes(1)
    const [input, options] = previewMock.mock.calls[0]
    expect(input).toEqual({ task_type: 'manual_notification_test', channel_ids: [1, 2] })
    expect(options?.signal).toBeInstanceOf(AbortSignal)
    expect(options?.shouldTriggerUnauthorized?.()).toBe(true)
    await resolveMicrotasks()
    expect(controller.getSnapshot()).toMatchObject({
      status: 'ready',
      preview: makePreview([1, 2]),
      notice: null,
    })
    expect(states).toEqual(['debouncing', 'loading', 'ready'])
    expect(controller.getSnapshot().preview?.confirm_token).toBe(TOKEN)
  })

  it('explicit preview cancels pending debounce and empty selection resets to idle', async () => {
    previewMock.mockReturnValue(new Promise<ManualNotificationPreviewDto>(() => {}))
    controller.setInput('manual_notification_test', [1], { auto: true })
    controller.previewNow()
    await resolveMicrotasks()
    expect(previewMock).toHaveBeenCalledTimes(1)
    expect(controller.getSnapshot().status).toBe('loading')
    vi.advanceTimersByTime(1000)
    expect(previewMock).toHaveBeenCalledTimes(1)

    controller.setInput('manual_notification_test', [], { auto: true })
    expect(controller.getSnapshot()).toMatchObject({ status: 'idle', preview: null })
    controller.previewNow()
    await resolveMicrotasks()
    expect(previewMock).toHaveBeenCalledTimes(1)
  })

  it('ignores identical input while letting a fresh preview be requested explicitly', async () => {
    controller.setInput('manual_notification_test', [1], { auto: false })
    expect(controller.getSnapshot().status).toBe('idle')
    controller.setInput('manual_notification_test', [1], { auto: true })
    expect(previewMock).not.toHaveBeenCalled()
    controller.previewNow()
    await resolveMicrotasks()
    expect(previewMock).toHaveBeenCalledTimes(1)
  })
})

describe('manual preview controller out-of-order and invalidation', () => {
  it('keeps only the latest response for repeated previews of the same selection', async () => {
    const first = deferred<ManualNotificationPreviewDto>()
    const second = deferred<ManualNotificationPreviewDto>()
    previewMock.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)

    controller.setInput('manual_notification_test', [3], { auto: false })
    controller.previewNow()
    await resolveMicrotasks()
    const firstSignal = previewMock.mock.calls[0][1]?.signal
    controller.previewNow()
    await resolveMicrotasks()
    const secondSignal = previewMock.mock.calls[1][1]?.signal
    expect(firstSignal?.aborted).toBe(true)
    expect(secondSignal?.aborted).toBe(false)

    second.resolve(makePreview([3], { confirm_token: `v1.${'C'.repeat(43)}` }))
    await resolveMicrotasks()
    expect(controller.getSnapshot().preview?.confirm_token).toBe(`v1.${'C'.repeat(43)}`)

    first.resolve(makePreview([3]))
    await resolveMicrotasks()
    expect(controller.getSnapshot().preview?.confirm_token).toBe(`v1.${'C'.repeat(43)}`)
    expect(controller.getSnapshot().status).toBe('ready')
  })

  it('discards ready and in-flight previews immediately when selection or task type changes', async () => {
    previewMock.mockResolvedValueOnce(makePreview([1]))
    controller.setInput('manual_notification_test', [1], { auto: false })
    controller.previewNow()
    await resolveMicrotasks()
    expect(controller.getSnapshot().status).toBe('ready')

    controller.setInput('manual_notification_test', [1, 2], { auto: false })
    expect(controller.getSnapshot()).toMatchObject({ status: 'idle', preview: null })

    const old = deferred<ManualNotificationPreviewDto>()
    previewMock.mockReturnValueOnce(old.promise)
    controller.previewNow()
    await resolveMicrotasks()
    const oldSignal = previewMock.mock.calls[1][1]?.signal
    controller.setInput('manual_domain_expiry_reminder', [1, 2], { auto: false })
    expect(oldSignal?.aborted).toBe(true)
    expect(controller.getSnapshot()).toMatchObject({ status: 'idle', preview: null })

    old.resolve(makePreview([1, 2], { task_type: 'manual_notification_test' }))
    await resolveMicrotasks()
    expect(controller.getSnapshot()).toMatchObject({ status: 'idle', preview: null })

    const current = deferred<ManualNotificationPreviewDto>()
    previewMock.mockReturnValueOnce(current.promise)
    controller.previewNow()
    await resolveMicrotasks()
    expect(previewMock).toHaveBeenLastCalledWith(
      { task_type: 'manual_domain_expiry_reminder', channel_ids: [1, 2] },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    )
    current.resolve(makePreview([1, 2], { task_type: 'manual_domain_expiry_reminder' }))
    await resolveMicrotasks()
    expect(controller.getSnapshot()).toMatchObject({
      status: 'ready',
      preview: { task_type: 'manual_domain_expiry_reminder', channel_ids: [1, 2] },
    })
  })

  it('rejects a preview response whose task type or channel list does not match the current selection', async () => {
    previewMock.mockResolvedValue(makePreview([1], { confirm_token: TOKEN }))
    controller.setInput('manual_notification_test', [1, 2], { auto: true })
    await vi.advanceTimersByTimeAsync(400)
    await resolveMicrotasks()
    expect(controller.getSnapshot()).toMatchObject({
      status: 'error',
      preview: null,
      errorCode: 'invalid_response',
    })

    previewMock.mockResolvedValueOnce(
      makePreview([1, 2], { task_type: 'manual_domain_expiry_reminder' }),
    )
    controller.setInput('manual_notification_test', [1, 2], { auto: true })
    await vi.advanceTimersByTimeAsync(400)
    await resolveMicrotasks()
    expect(controller.getSnapshot()).toMatchObject({
      status: 'error',
      preview: null,
      errorCode: 'invalid_response',
    })
  })

  it('does not report an error when an in-flight request is abandoned by a selection change', async () => {
    const pending = deferred<ManualNotificationPreviewDto>()
    previewMock.mockReturnValueOnce(pending.promise)
    controller.setInput('manual_notification_test', [1], { auto: false })
    controller.previewNow()
    await resolveMicrotasks()
    controller.setInput('manual_notification_test', [2], { auto: false })
    pending.reject(new DOMException('aborted', 'AbortError'))
    await resolveMicrotasks()
    expect(controller.getSnapshot()).toMatchObject({
      status: 'idle',
      preview: null,
      errorCode: null,
      errorMessage: null,
      notice: null,
    })
  })

  it('invalidates for channel changes and confirmation stale without auto re-previewing', async () => {
    previewMock.mockResolvedValue(makePreview([1]))
    controller.setInput('manual_notification_test', [1], { auto: false })
    controller.previewNow()
    await resolveMicrotasks()
    expect(controller.getSnapshot().status).toBe('ready')

    controller.invalidateForConfirmationStale()
    expect(controller.getSnapshot()).toEqual({
      status: 'idle',
      preview: null,
      errorCode: null,
      errorMessage: null,
      notice: 'confirmation_stale',
    })
    controller.invalidateForChannelChange()
    expect(controller.getSnapshot()).toMatchObject({
      status: 'idle',
      preview: null,
      notice: 'channels_changed',
    })
    await vi.advanceTimersByTimeAsync(1000)
    expect(previewMock).toHaveBeenCalledTimes(1)
  })
})

describe('manual preview controller errors, timeout, auth and lifecycle', () => {
  it('maps channel_not_found and channel_disabled to channel-change notice and invalidates channels', async () => {
    for (const code of ['channel_not_found', 'channel_disabled'] as const) {
      onChannelsInvalid.mockClear()
      previewMock.mockRejectedValueOnce(new ApiError(404, code))
      controller.setInput('manual_notification_test', [1], { auto: false })
      controller.previewNow()
      await resolveMicrotasks()
      expect(controller.getSnapshot()).toMatchObject({
        status: 'error',
        preview: null,
        notice: 'channels_changed',
        errorCode: code,
      })
      expect(onChannelsInvalid).toHaveBeenCalledTimes(1)
    }
  })

  it('maps confirmation_stale preview error to a re-preview notice without calling channel refresh', async () => {
    previewMock.mockRejectedValueOnce(new ApiError(409, 'confirmation_stale'))
    controller.setInput('manual_notification_test', [1], { auto: false })
    controller.previewNow()
    await resolveMicrotasks()
    expect(controller.getSnapshot()).toMatchObject({
      status: 'error',
      preview: null,
      notice: 'confirmation_stale',
    })
    expect(onChannelsInvalid).not.toHaveBeenCalled()
  })

  it('bounds preview waits with timeout even if the API promise never settles, without retrying', async () => {
    let capturedSignal: AbortSignal | undefined
    previewMock.mockImplementation(
      (_input, options) =>
        new Promise<ManualNotificationPreviewDto>(() => {
          capturedSignal = options?.signal
        }),
    )
    controller.setInput('manual_notification_test', [1], { auto: false })
    controller.previewNow()
    await resolveMicrotasks()
    await vi.advanceTimersByTimeAsync(14_999)
    expect(controller.getSnapshot().status).toBe('loading')
    await vi.advanceTimersByTimeAsync(1)
    await resolveMicrotasks()
    expect(capturedSignal?.aborted).toBe(true)
    expect(previewMock).toHaveBeenCalledTimes(1)
    expect(controller.getSnapshot()).toMatchObject({
      status: 'error',
      preview: null,
      errorCode: 'timeout',
    })
  })

  it('reports malformed preview failures as invalid response without exposing raw data', async () => {
    previewMock.mockRejectedValueOnce(new InvalidTaskLogResponseError())
    controller.setInput('manual_notification_test', [1], { auto: false })
    controller.previewNow()
    await resolveMicrotasks()
    expect(controller.getSnapshot()).toMatchObject({
      status: 'error',
      errorCode: 'invalid_response',
      preview: null,
    })
    expect(controller.getSnapshot().errorMessage).not.toContain('InvalidTaskLogResponseError')
  })

  it('prevents old-session 401 from triggering global expiry and discards late old-epoch responses', async () => {
    const old = deferred<ManualNotificationPreviewDto>()
    previewMock.mockReturnValueOnce(old.promise)
    controller.setInput('manual_notification_test', [1], { auto: false })
    controller.previewNow()
    await resolveMicrotasks()
    const guard = previewMock.mock.calls[0][1]?.shouldTriggerUnauthorized
    expect(guard?.()).toBe(true)
    auth = { epoch: 2, isAuthenticated: true }
    expect(guard?.()).toBe(false)
    auth = { epoch: 2, isAuthenticated: false }
    expect(guard?.()).toBe(false)
    auth = { epoch: 2, isAuthenticated: true }

    old.resolve(makePreview([1]))
    await resolveMicrotasks()
    expect(controller.getSnapshot()).toMatchObject({ status: 'idle', preview: null })
  })

  it('clears in-flight previews on epoch change errors and does not show stale notices', async () => {
    const old = deferred<ManualNotificationPreviewDto>()
    previewMock.mockReturnValueOnce(old.promise)
    controller.setInput('manual_notification_test', [1], { auto: false })
    controller.previewNow()
    await resolveMicrotasks()
    auth = { epoch: 3, isAuthenticated: true }
    old.reject(new ApiError(401, 'unauthorized'))
    await resolveMicrotasks()
    expect(controller.getSnapshot()).toMatchObject({
      status: 'idle',
      preview: null,
      errorCode: null,
      errorMessage: null,
      notice: null,
    })
  })

  it('disables cleanly, stops notifying after dispose and ignores late responses', async () => {
    const pending = deferred<ManualNotificationPreviewDto>()
    previewMock.mockReturnValueOnce(pending.promise)
    const listener = vi.fn()
    controller.subscribe(listener)
    controller.setInput('manual_notification_test', [1], { auto: false })
    controller.previewNow()
    await resolveMicrotasks()
    controller.setEnabled(false)
    expect(controller.getSnapshot().status).toBe('idle')
    const callsAfterDisable = listener.mock.calls.length
    controller.previewNow()
    await resolveMicrotasks()
    expect(previewMock).toHaveBeenCalledTimes(1)
    pending.resolve(makePreview([1]))
    await resolveMicrotasks()
    expect(listener.mock.calls.length).toBe(callsAfterDisable)

    const late = deferred<ManualNotificationPreviewDto>()
    controller.setEnabled(true)
    previewMock.mockReturnValueOnce(late.promise)
    controller.previewNow()
    await resolveMicrotasks()
    const callsBeforeDispose = listener.mock.calls.length
    expect(callsBeforeDispose).toBeGreaterThan(callsAfterDisable)
    controller.dispose()
    late.resolve(makePreview([1]))
    await resolveMicrotasks()
    expect(controller.getSnapshot().status).toBe('loading')
    expect(listener.mock.calls.length).toBe(callsBeforeDispose)
  })

  it('resets to the safe default type and empty selection', async () => {
    previewMock.mockResolvedValue(makePreview([1]))
    controller.setInput('manual_domain_expiry_reminder', [1], { auto: true })
    controller.reset()
    expect(controller.getSnapshot()).toMatchObject({ status: 'idle', preview: null })
    vi.advanceTimersByTime(400)
    await resolveMicrotasks()
    expect(previewMock).not.toHaveBeenCalled()
    controller.previewNow()
    await resolveMicrotasks()
    expect(previewMock).not.toHaveBeenCalled()
    controller.setInput('manual_notification_test', [1], { auto: false })
    controller.previewNow()
    await resolveMicrotasks()
    expect(previewMock).toHaveBeenLastCalledWith(
      { task_type: 'manual_notification_test', channel_ids: [1] },
      expect.any(Object),
    )
  })
})
