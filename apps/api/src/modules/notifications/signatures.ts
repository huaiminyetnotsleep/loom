import { base64ToBytes, bytesToBase64, toArrayBuffer, utf8Encode } from './encoding.js'

const hmacSha256Base64 = async (key: Uint8Array, message: Uint8Array): Promise<string> => {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(key),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signature = await crypto.subtle.sign('HMAC', cryptoKey, toArrayBuffer(message))
  return bytesToBase64(new Uint8Array(signature))
}

/**
 * 飞书自定义机器人签名：以 `timestamp + "\n" + secret` 为 HMAC 密钥，
 * 对空内容做 HMAC-SHA256 后 base64；timestamp 为秒。
 */
export const signFeishuRequest = (secret: string, timestampSeconds: string): Promise<string> =>
  hmacSha256Base64(utf8Encode(`${timestampSeconds}\n${secret}`), new Uint8Array())

/**
 * 钉钉自定义机器人签名：以 `secret` 为 HMAC 密钥，对 `timestamp + "\n" + secret`
 * 做 HMAC-SHA256 后 base64（URL 编码由 URL 查询参数完成）；timestamp 为毫秒。
 */
export const signDingTalkRequest = (secret: string, timestampMs: string): Promise<string> =>
  hmacSha256Base64(utf8Encode(secret), utf8Encode(`${timestampMs}\n${secret}`))

const STANDARD_WEBHOOK_SECRET_PREFIX = 'whsec_'

/**
 * 解析 Standard Webhooks 签名密钥：`whsec_` 前缀后为严格 base64 编码的原始字节；
 * 无前缀时直接使用 UTF-8 文本。前缀后 base64 非法或解码为空时返回 null。
 */
export const resolveStandardWebhookSecret = (secret: string): Uint8Array | null => {
  if (!secret.startsWith(STANDARD_WEBHOOK_SECRET_PREFIX)) return utf8Encode(secret)
  try {
    const decoded = base64ToBytes(secret.slice(STANDARD_WEBHOOK_SECRET_PREFIX.length))
    return decoded.byteLength === 0 ? null : decoded
  } catch {
    return null
  }
}

/**
 * Standard Webhooks 对称签名：用解析后的密钥字节对 `id.timestamp.payload` 做
 * HMAC-SHA256 后 base64，输出 `v1,<base64>`。
 */
export const signStandardWebhook = async (
  key: Uint8Array,
  id: string,
  timestampSeconds: string,
  payload: string,
): Promise<string> => {
  const signature = await hmacSha256Base64(key, utf8Encode(`${id}.${timestampSeconds}.${payload}`))
  return `v1,${signature}`
}
