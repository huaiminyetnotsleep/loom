/** 首次设置密码要求的最小字符数。 */
export const PASSWORD_MIN_LENGTH = 12
/** 首次初始化令牌要求的最小字符数；来自 LOOM_SETUP_TOKEN 等部署环境变量。 */
export const SETUP_TOKEN_MIN_LENGTH = 32
/** 新会话的固定有效期（秒）。 */
export const SESSION_TTL_SECONDS = 8 * 60 * 60

/** `/api/auth/state` 的响应形状，前后端共享单一事实来源。 */
export interface AuthState {
  isSetup: boolean
  isAuthenticated: boolean
}

/** 密码派生凭据；仅包含盐、哈希和迭代次数，不包含密码明文。 */
export interface PasswordCredentials {
  /** 随机盐的十六进制表示。 */
  salt: string
  /** 派生哈希的十六进制表示。 */
  hash: string
  /** 派生及后续校验使用的 PBKDF2 迭代次数。 */
  iterations: number
}

/** 将字节编码为十六进制，便于 SQLite 和 D1 以字符串存储。 */
export function toHex(bytes: ArrayBuffer | Uint8Array): string {
  return Array.from(new Uint8Array(bytes as ArrayBuffer), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
}

/** 解码小写十六进制字符串；格式无效时抛错。 */
export function fromHex(hex: string): Uint8Array<ArrayBuffer> {
  if (hex.length % 2 !== 0 || !/^[0-9a-f]*$/.test(hex)) throw new Error('Invalid hex')
  return Uint8Array.from(hex.match(/.{2}/g) ?? [], (pair) => parseInt(pair, 16))
}

/** 使用 Web Crypto 的 PBKDF2-SHA256 派生 256 位密码哈希。 */
export async function pbkdf2(
  password: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  )
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    key,
    256,
  )
  return toHex(bits)
}

/** 为新密码生成随机盐和派生哈希，默认使用 310,000 次迭代。 */
export async function hashPassword(
  password: string,
  iterations = 310_000,
): Promise<PasswordCredentials> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  return { salt: toHex(salt), hash: await pbkdf2(password, salt, iterations), iterations }
}

/** 按保存的参数重新派生哈希，并逐字节比较结果。 */
export async function verifyPassword(
  password: string,
  stored: PasswordCredentials,
): Promise<boolean> {
  const candidate = await pbkdf2(password, fromHex(stored.salt), stored.iterations)
  if (candidate.length !== stored.hash.length) return false
  const a = fromHex(candidate)
  const b = fromHex(stored.hash)
  let diff = 0
  for (let index = 0; index < a.length; index += 1) diff |= a[index] ^ b[index]
  return diff === 0
}

/** 常数时间比较两个字符串；长度不同立即返回。比对前先各自哈希可保证等长。 */
export function timingSafeEqual(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a)
  const right = new TextEncoder().encode(b)
  if (left.length !== right.length) return false
  let diff = 0
  for (let index = 0; index < left.length; index += 1) diff |= left[index] ^ right[index]
  return diff === 0
}

/** 计算字符串的 SHA-256 哈希；会话令牌入库前使用。 */
export async function sha256Hex(value: string): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))
}

/** 生成 32 字节的加密随机会话令牌，以十六进制返回原文。 */
export function newSessionToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** 根据当前时间计算新会话的到期时间。 */
export function sessionExpiresAt(now: Date): string {
  return new Date(now.getTime() + SESSION_TTL_SECONDS * 1000).toISOString()
}

/** 浏览器会话 Cookie 名称。 */
export const SESSION_COOKIE = 'loom_session'

/** 构造会话 Cookie；生产 HTTPS 环境必须启用 secure。 */
export function sessionCookie(token: string, expiresAt: string, secure: boolean): string {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_SECONDS}; Expires=${new Date(expiresAt).toUTCString()}${secure ? '; Secure' : ''}`
}

/** 构造立即过期的 Cookie，用于清除浏览器中的会话。 */
export function clearedSessionCookie(secure: boolean): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`
}

/** 从请求 Cookie 头中读取会话令牌；不存在或为空时返回 null。 */
export function readSessionToken(cookieHeader: string | null | undefined): string | null {
  if (!cookieHeader) return null
  for (const part of cookieHeader.split(';')) {
    const [name, ...rest] = part.trim().split('=')
    if (name === SESSION_COOKIE) return rest.join('=') || null
  }
  return null
}
