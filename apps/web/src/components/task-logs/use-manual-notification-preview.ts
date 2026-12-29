import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { previewManualNotification } from '@/api/task-logs'
import { useAuthStore } from '@/stores/auth'
import { createManualPreviewController } from './manual-preview-controller'

/**
 * 手动预览控制器在组件中的绑定：仅在弹窗内容挂载期间存活，
 * 预览令牌只留在内存，不写入持久化存储，也不输出到控制台。
 */
export function useManualNotificationPreview(enabled: boolean, onChannelsInvalid?: () => void) {
  const onChannelsInvalidRef = useRef(onChannelsInvalid)
  onChannelsInvalidRef.current = onChannelsInvalid
  const sessionEpoch = useAuthStore((state) => state.sessionEpoch)
  const previousEpochRef = useRef(sessionEpoch)
  const [controller] = useState(() =>
    createManualPreviewController({
      preview: previewManualNotification,
      getAuth: () => {
        const auth = useAuthStore.getState()
        return { epoch: auth.sessionEpoch, isAuthenticated: auth.isAuthenticated }
      },
      onChannelsInvalid: () => onChannelsInvalidRef.current?.(),
    }),
  )

  useEffect(() => {
    controller.setEnabled(enabled)
    // StrictMode 会立刻执行一次清理再重建 effect；挂起而不是永久销毁控制器，
    // 这样同一控制器可恢复，且清理仍会中止请求、清掉防抖并作废旧令牌。
    return () => controller.suspend()
  }, [controller, enabled])

  useEffect(() => {
    if (previousEpochRef.current === sessionEpoch) return
    previousEpochRef.current = sessionEpoch
    controller.invalidateForConfirmationStale()
  }, [controller, sessionEpoch])

  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  )

  return {
    state,
    setInput: controller.setInput,
    previewNow: controller.previewNow,
    invalidateForChannelChange: controller.invalidateForChannelChange,
    invalidateForConfirmationStale: controller.invalidateForConfirmationStale,
    reset: controller.reset,
  }
}
