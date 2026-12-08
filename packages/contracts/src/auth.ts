export const PASSWORD_MIN_LENGTH = 12
export const SESSION_DAYS = 30

export interface PasswordCredentials {
  salt: string
  hash: string
  iterations: number
}

// Stored as hex so both SQLite (Node) and D1 return identical string values.
export function toHex(bytes: ArrayBuffer | Uint8Array): string {
  return Array.from(new Uint8Array(bytes as ArrayBuffer), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
}

export function fromHex(hex: string): Uint8Array<ArrayBuffer> {
  if (hex.length % 2 !== 0 || !/^[0-9a-f]*$/.test(hex)) throw new Error('Invalid hex')
  return Uint8Array.from(hex.match(/.{2}/g) ?? [], (pair) => parseInt(pair, 16))
}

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

export async function hashPassword(
  password: string,
  iterations = 310_000,
): Promise<PasswordCredentials> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  return { salt: toHex(salt), hash: await pbkdf2(password, salt, iterations), iterations }
}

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

export async function sha256Hex(value: string): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))
}

export function newSessionToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export function isoNow(): string {
  return new Date().toISOString()
}

export function isoPlusDays(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString()
}

export const SESSION_COOKIE = 'loom_session'

// `secure` must be true in production (HTTPS). It is only disabled for local HTTP validation.
export function sessionCookie(token: string, expiresAt: string, secure: boolean): string {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86_400}; Expires=${expiresAt}${secure ? '; Secure' : ''}`
}

export function clearedSessionCookie(secure: boolean): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`
}

export function readSessionToken(cookieHeader: string | null | undefined): string | null {
  if (!cookieHeader) return null
  for (const part of cookieHeader.split(';')) {
    const [name, ...rest] = part.trim().split('=')
    if (name === SESSION_COOKIE) return rest.join('=') || null
  }
  return null
}
