import { afterEach, describe, expect, it, vi } from 'vitest'
import { copyText } from '../clipboard'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('copyText', () => {
  it('uses the Clipboard API when it succeeds', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })

    await expect(copyText('example.com')).resolves.toBe(true)
    expect(writeText).toHaveBeenCalledWith('example.com')
  })

  it('falls back to document copy when Clipboard API rejects', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('clipboard unavailable'))
    const removeChild = vi.fn()
    const appendChild = vi.fn()
    const textarea = {
      value: '',
      style: {} as CSSStyleDeclaration,
      setAttribute: vi.fn(),
      select: vi.fn(),
    }
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    vi.stubGlobal('document', {
      createElement: vi.fn(() => textarea),
      body: { appendChild, removeChild },
      execCommand: vi.fn(() => true),
    })

    await expect(copyText('example.com')).resolves.toBe(true)
    expect(textarea.value).toBe('example.com')
    expect(appendChild).toHaveBeenCalledWith(textarea)
    expect(removeChild).toHaveBeenCalledWith(textarea)
  })

  it('returns false when no browser document is available', async () => {
    vi.stubGlobal('document', undefined)
    await expect(copyText('example.com')).resolves.toBe(false)
  })

  it('returns false when the DOM copy fallback fails', async () => {
    const textarea = {
      value: '',
      style: {} as CSSStyleDeclaration,
      setAttribute: vi.fn(),
      select: vi.fn(),
    }
    const removeChild = vi.fn()
    vi.stubGlobal('navigator', undefined)
    vi.stubGlobal('document', {
      createElement: vi.fn(() => textarea),
      body: { appendChild: vi.fn(), removeChild },
      execCommand: vi.fn(() => {
        throw new Error('copy failed')
      }),
    })

    await expect(copyText('example.com')).resolves.toBe(false)
    expect(removeChild).toHaveBeenCalledWith(textarea)
  })

  it('returns false when both clipboard paths refuse the copy', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('clipboard denied'))
    const textarea = {
      value: '',
      style: {} as CSSStyleDeclaration,
      setAttribute: vi.fn(),
      select: vi.fn(),
    }
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    vi.stubGlobal('document', {
      createElement: vi.fn(() => textarea),
      body: { appendChild: vi.fn(), removeChild: vi.fn() },
      execCommand: vi.fn(() => false),
    })

    await expect(copyText('example.com')).resolves.toBe(false)
  })
})
