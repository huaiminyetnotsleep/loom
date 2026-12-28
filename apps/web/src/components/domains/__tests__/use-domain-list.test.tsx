import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useDomainList } from '../use-domain-list'

const mocks = vi.hoisted(() => ({ options: undefined as Record<string, unknown> | undefined }))
vi.mock('@tanstack/react-query', () => ({
  useQuery: (options: Record<string, unknown>) => {
    mocks.options = options
    return { data: undefined }
  },
}))

function ListConsumer({ localDate }: { localDate: string | null }) {
  useDomainList(localDate)
  return null
}

beforeEach(() => {
  mocks.options = undefined
})

describe('useDomainList', () => {
  it('does not retain previous page data as placeholder data', () => {
    renderToStaticMarkup(<ListConsumer localDate="2026-12-31" />)
    expect(mocks.options).toBeDefined()
    expect(mocks.options).not.toHaveProperty('placeholderData')
  })

  it('enables the list for a ready system date and isolates query keys by local date', () => {
    renderToStaticMarkup(<ListConsumer localDate="2026-12-31" />)
    const first = mocks.options as {
      queryKey: readonly unknown[]
      enabled: boolean
      queryFn: (...args: unknown[]) => Promise<unknown>
    }
    expect(first.enabled).toBe(true)
    expect(first.queryKey[0]).toBe('domains')
    expect(first.queryKey.at(-1)).toBe('2026-12-31')

    renderToStaticMarkup(<ListConsumer localDate="2027-01-01" />)
    const next = mocks.options as { queryKey: readonly unknown[]; enabled: boolean }
    expect(next.enabled).toBe(true)
    expect(next.queryKey).not.toEqual(first.queryKey)
    expect(next.queryKey.slice(0, -1)).toEqual(first.queryKey.slice(0, -1))
    expect(next.queryKey.at(-1)).toBe('2027-01-01')
  })

  it('does not fetch and carries no placeholder when the system local date is unavailable', () => {
    renderToStaticMarkup(<ListConsumer localDate={null} />)
    const options = mocks.options as {
      queryKey: readonly unknown[]
      enabled: boolean
      queryFn?: (...args: unknown[]) => Promise<unknown>
    }
    expect(options.enabled).toBe(false)
    expect(options.queryKey.at(-1)).toBeNull()
    expect(options).not.toHaveProperty('placeholderData')
  })
})
