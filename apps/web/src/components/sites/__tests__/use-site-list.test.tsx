import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { useSiteList } from '../use-site-list'

const mocks = vi.hoisted(() => ({ options: undefined as object | undefined }))
vi.mock('@tanstack/react-query', () => ({
  useQuery: (options: object) => {
    mocks.options = options
    return { data: undefined }
  },
}))

function ListConsumer({ enabled = true }: { enabled?: boolean }) {
  useSiteList({ enabled })
  return null
}

describe('useSiteList', () => {
  it('does not retain previous page data as placeholder data', () => {
    mocks.options = undefined
    renderToStaticMarkup(<ListConsumer />)
    expect(mocks.options).toBeDefined()
    expect(mocks.options).not.toHaveProperty('placeholderData')
  })

  it('enables the paged query by default and passes enabled through', () => {
    mocks.options = undefined
    renderToStaticMarkup(<ListConsumer />)
    expect(mocks.options).toMatchObject({ enabled: true })

    mocks.options = undefined
    renderToStaticMarkup(<ListConsumer enabled={false} />)
    expect(mocks.options).toMatchObject({ enabled: false })
  })
})
