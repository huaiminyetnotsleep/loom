import { normalizeNotificationTimestamp } from '@loom/contracts/notifications'
import type { Database } from '@loom/database/domains'
import { appSettings } from '@loom/database/notifications'
import { base64ToBytes, bytesToBase64, toArrayBuffer, utf8Decode, utf8Encode } from './encoding.js'

/**
 * 通知渠道配置的加解密：AES-256-GCM（Web Crypto），密钥 32 字节随机数，base64 后作为
 * JSON 字符串存在 app_settings 的固定键下。密文带 `v1:` 版本前缀，载荷为 iv(12B) || 密文与标签。
 */

export const NOTIFICATION_CONFIG_KEY_SETTING = 'notifications.config_key'
const NOTIFICATION_CONFIG_CIPHER_PREFIX = 'v1:'

const CONFIG_KEY_BYTES = 32
const GCM_IV_BYTES = 12
const GCM_TAG_BYTES = 16

const importConfigKey = (key: Uint8Array, usages: readonly KeyUsage[]) =>
  crypto.subtle.importKey('raw', toArrayBuffer(key), { name: 'AES-GCM' }, false, [...usages])

/** 用 32 字节密钥加密配置对象；密文自带 v1 前缀，每次使用随机 IV。 */
export async function encryptNotificationConfig(config: unknown, key: Uint8Array): Promise<string> {
  if (key.byteLength !== CONFIG_KEY_BYTES) throw new RangeError('Invalid notification config key')
  const serialized = JSON.stringify(config)
  if (serialized === undefined) throw new TypeError('Notification config is not JSON serializable')
  const aesKey = await importConfigKey(key, ['encrypt'])
  const iv = crypto.getRandomValues(new Uint8Array(GCM_IV_BYTES))
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      aesKey,
      toArrayBuffer(utf8Encode(serialized)),
    ),
  )
  const combined = new Uint8Array(iv.byteLength + ciphertext.byteLength)
  combined.set(iv)
  combined.set(ciphertext, iv.byteLength)
  return `${NOTIFICATION_CONFIG_CIPHER_PREFIX}${bytesToBase64(combined)}`
}

export type DecryptNotificationConfigResult = { ok: true; value: unknown } | { ok: false }

/**
 * 解密配置文本并解析 JSON；前缀、base64、长度、认证标签或 JSON 任一不合法都返回
 * `{ ok: false }`，不向调用方抛出异常。
 */
export async function decryptNotificationConfig(
  encrypted: string,
  key: Uint8Array,
): Promise<DecryptNotificationConfigResult> {
  try {
    if (key.byteLength !== CONFIG_KEY_BYTES) return { ok: false }
    if (!encrypted.startsWith(NOTIFICATION_CONFIG_CIPHER_PREFIX)) return { ok: false }
    const combined = base64ToBytes(encrypted.slice(NOTIFICATION_CONFIG_CIPHER_PREFIX.length))
    if (combined.byteLength < GCM_IV_BYTES + GCM_TAG_BYTES) return { ok: false }
    const iv = combined.subarray(0, GCM_IV_BYTES)
    const ciphertext = combined.subarray(GCM_IV_BYTES)
    const aesKey = await importConfigKey(key, ['decrypt'])
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      aesKey,
      toArrayBuffer(ciphertext),
    )
    const value: unknown = JSON.parse(utf8Decode(new Uint8Array(plaintext)))
    return { ok: true, value }
  } catch {
    return { ok: false }
  }
}

const parseStoredConfigKey = (stored: string): Uint8Array | null => {
  try {
    const value: unknown = JSON.parse(stored)
    if (typeof value !== 'string') return null
    const key = base64ToBytes(value)
    return key.byteLength === CONFIG_KEY_BYTES ? key : null
  } catch {
    return null
  }
}

export type NotificationConfigKeyResult =
  | { ok: true; key: Uint8Array }
  | { ok: false; reason: 'not_found' | 'storage_error' | 'invalid_key' }

type NotificationConfigSettingResult = { ok: true; value: string | null } | { ok: false }

const readConfigKeySetting = async (
  settings: ReturnType<typeof appSettings>,
): Promise<NotificationConfigSettingResult> => {
  try {
    return { ok: true, value: await settings.get(NOTIFICATION_CONFIG_KEY_SETTING) }
  } catch {
    return { ok: false }
  }
}

const toConfigKeyResult = (stored: string): NotificationConfigKeyResult => {
  const key = parseStoredConfigKey(stored)
  return key === null ? { ok: false, reason: 'invalid_key' } : { ok: true, key }
}

/** 只读读取配置密钥：不创建或改写设置，区分不存在、存储损坏与数据库故障。 */
export async function readNotificationConfigKey(
  db: Database,
): Promise<NotificationConfigKeyResult> {
  const result = await readConfigKeySetting(appSettings(db))
  if (!result.ok) return { ok: false, reason: 'storage_error' }
  if (result.value === null) return { ok: false, reason: 'not_found' }
  return toConfigKeyResult(result.value)
}

/**
 * 读取通知配置密钥；不存在时生成并按「不存在才插入」写入。并发首次使用时后到者读回
 * 先到者写入的密钥，两个实例得到同一把密钥。入口先校验并归一化 `now`，非法抛
 * `RangeError`；数据库读写失败与已存密钥损坏分别以 `storage_error`、`invalid_key` 返回。
 */
export async function getOrCreateNotificationConfigKey(
  db: Database,
  now: string,
): Promise<NotificationConfigKeyResult> {
  const normalizedNow = normalizeNotificationTimestamp(now)
  const existing = await readNotificationConfigKey(db)
  if (existing.ok || existing.reason !== 'not_found') return existing
  const settings = appSettings(db)
  const generated = crypto.getRandomValues(new Uint8Array(CONFIG_KEY_BYTES))
  let inserted: boolean
  try {
    inserted = await settings.insertIfAbsent(
      NOTIFICATION_CONFIG_KEY_SETTING,
      JSON.stringify(bytesToBase64(generated)),
      normalizedNow,
    )
  } catch {
    return { ok: false, reason: 'storage_error' }
  }
  if (inserted) return { ok: true, key: generated }
  return readNotificationConfigKey(db)
}
