import { TASK_LOG_REQUEST_ID_PATTERN } from '@loom/contracts/task-logs'

let fallbackCounter = 0

function randomHexBytes(byteLength: number): string | null {
  const cryptoSource = typeof globalThis.crypto === 'undefined' ? null : globalThis.crypto
  if (cryptoSource === null || typeof cryptoSource.getRandomValues !== 'function') return null
  try {
    const bytes = new Uint8Array(byteLength)
    cryptoSource.getRandomValues(bytes)
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  } catch {
    return null
  }
}

/**
 * 为每次新的明确手动发送生成独立的请求 ID。
 * 优先使用非安全上下文也可用的 crypto.getRandomValues（不依赖 randomUUID）；
 * 缺少该接口时退回时间戳、单调计数与随机串拼接，结果始终满足契约的可见 ASCII 格式。
 */
export function generateManualRequestId(): string {
  const random = randomHexBytes(16)
  if (random !== null) {
    const candidate = `manual-${random}`
    if (TASK_LOG_REQUEST_ID_PATTERN.test(candidate)) return candidate
  }
  fallbackCounter = (fallbackCounter + 1) % 1_000_000_000
  let suffix = ''
  for (let index = 0; index < 20; index += 1) {
    suffix += Math.floor(Math.random() * 36).toString(36)
  }
  const candidate = `manual-${Date.now().toString(36)}-${fallbackCounter.toString(36)}-${suffix}`
  return candidate.slice(0, 128)
}
