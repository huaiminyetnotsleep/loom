/** Workers 与 Node 通用（Workers 无 Buffer），用 TextEncoder/TextDecoder 与 btoa/atob。 */

const BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/

export const utf8Encode = (value: string): Uint8Array => new TextEncoder().encode(value)

export const utf8Decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)

/** 复制到独立的 ArrayBuffer，满足 Web Crypto 的 BufferSource 要求且不共享底层缓冲。 */
export const toArrayBuffer = (bytes: Uint8Array): ArrayBuffer => {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy.buffer
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

/** 严格解码标准 base64：非法字符、长度或填充不合法时抛 RangeError。 */
export function base64ToBytes(value: string): Uint8Array {
  if (value.length % 4 !== 0 || !BASE64_PATTERN.test(value)) {
    throw new RangeError('Invalid base64')
  }
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}
