import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { useDomainList } from '../use-domain-list'

const mocks = vi.hoisted(() => ({ options: undefined as object | undefined }))
vi.mock('@tanstack/react-query', () => ({
  useQuery: (options: object) => {
    mocks.options = options
    return { data: undefined }
  },
}))

function ListConsumer() {
  useDomainList()
  return null
}

describe('useDomainList', () => {
  it('does not retain previous page data as placeholder data', () => {
    mocks.options = undefined
    renderToStaticMarkup(<ListConsumer />)
    expect(mocks.options).toBeDefined()
    expect(mocks.options).not.toHaveProperty('placeholderData')
  })
})
