const STORAGE_KEY = 'loom.remembered-password'
const STORAGE_PREFIX = 'loom::v1::'
const KEY_SALT = 'loom-webui::remembered-password'

/**
 * 这里使用可逆混淆，而不是加密：只避免密码在 localStorage 中被肉眼直读，
 * 不能防止能读取浏览器存储的人还原内容。
 */
function xorBytes(value: Uint8Array, key: Uint8Array): Uint8Array<ArrayBuffer> {
  const result = new Uint8Array(value.length)
  for (let index = 0; index < value.length; index += 1) {
    result[index] = value[index] ^ key[index % key.length]
  }
  return result
}

function toBase64(bytes: Uint8Array): string {
  return btoa(String.fromCodePoint(...bytes))
}

function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  const decoded = atob(value)
  const bytes = new Uint8Array(decoded.length)
  for (let index = 0; index < decoded.length; index += 1) {
    bytes[index] = decoded.charCodeAt(index)
  }
  return bytes
}

function readStorage(storage: Storage): string | null {
  try {
    const raw = storage.getItem(STORAGE_KEY)
    if (!raw) return null
    if (!raw.startsWith(STORAGE_PREFIX)) {
      storage.removeItem(STORAGE_KEY)
      return null
    }

    const encoded = raw.slice(STORAGE_PREFIX.length)
    const key = new TextEncoder().encode(`${KEY_SALT}${window.location.host}`)
    const passwordBytes = xorBytes(fromBase64(encoded), key)
    const password = new TextDecoder().decode(passwordBytes)
    return password.length === 0 ? null : password
  } catch {
    try {
      storage.removeItem(STORAGE_KEY)
    } catch {
      // 隐私模式或配额限制下可能无法清理；保持调用方安全即可。
    }
    return null
  }
}

export function readRememberedPassword(): string | null {
  try {
    const storage = window.localStorage
    return readStorage(storage)
  } catch {
    return null
  }
}

export function saveRememberedPassword(password: string): void {
  if (password.length === 0) {
    clearRememberedPassword()
    return
  }

  try {
    const storage = window.localStorage
    const key = new TextEncoder().encode(`${KEY_SALT}${window.location.host}`)
    storage.setItem(
      STORAGE_KEY,
      `${STORAGE_PREFIX}${toBase64(xorBytes(new TextEncoder().encode(password), key))}`,
    )
  } catch {
    // 隐私模式或配额满时保存失败不影响登录。
  }
}

export function clearRememberedPassword(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY)
  } catch {
    // localStorage 不可用时无需处理。
  }
}
