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

function ListConsumer() {
  useSiteList()
  return null
}

describe('useSiteList', () => {
  it('does not retain previous page data as placeholder data', () => {
    mocks.options = undefined
    renderToStaticMarkup(<ListConsumer />)
    expect(mocks.options).toBeDefined()
    expect(mocks.options).not.toHaveProperty('placeholderData')
  })
})
