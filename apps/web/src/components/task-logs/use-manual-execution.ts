import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { executeManualNotification, lookupManualNotification } from '@/api/task-logs'
import { useAuthStore } from '@/stores/auth'
import {
  createManualExecutionStore,
  type ManualStartExecutionInput,
} from './manual-execution-controller'
import { generateManualRequestId } from './manual-request-id'

/** 模块级唯一的手动执行状态：跨页面切换/重挂保留当前会话的在途请求与结果，切换会话时清空。 */
export const manualExecutionStore = createManualExecutionStore({
  execute: executeManualNotification,
  lookup: lookupManualNotification,
  generateRequestId: generateManualRequestId,
  getAuth: () => {
    const auth = useAuthStore.getState()
    return { epoch: auth.sessionEpoch, isAuthenticated: auth.isAuthenticated }
  },
})

export function useManualExecution() {
  const queryClient = useQueryClient()
  const sessionEpoch = useAuthStore((state) => state.sessionEpoch)
  const store = manualExecutionStore

  useEffect(() => {
    store.syncEpoch(sessionEpoch)
  }, [store, sessionEpoch])

  const subscribe = useCallback((listener: () => void) => store.subscribe(listener), [store])
  const getSnapshot = useCallback(() => store.getSnapshot(sessionEpoch), [store, sessionEpoch])
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)

  const startExecution = useCallback(
    (input: ManualStartExecutionInput) => store.startExecution(input, queryClient),
    [store, queryClient],
  )
  const lookup = useCallback(() => store.lookup(queryClient), [store, queryClient])
  const startNewTask = useCallback(() => store.startNewTask(), [store])
  const acknowledgeStaleNotice = useCallback(() => store.acknowledgeStaleNotice(), [store])

  return {
    record: snapshot.record,
    staleNotice: snapshot.staleNotice,
    startExecution,
    lookup,
    startNewTask,
    acknowledgeStaleNotice,
  }
}
