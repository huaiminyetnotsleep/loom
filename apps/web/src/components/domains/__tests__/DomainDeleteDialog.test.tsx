import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { domainsQueryKey, tagsQueryKey } from '@/api'
import { DomainDeleteDialog } from '../DomainDeleteDialog'

const mocks = vi.hoisted(() => ({
  invalidate: vi.fn().mockResolvedValue(undefined),
  remove: vi.fn().mockResolvedValue(undefined),
  mutationFn: undefined as ((id: number) => Promise<void>) | undefined,
}))

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: mocks.invalidate }),
  useMutation: (options: { mutationFn: (id: number) => Promise<void> }) => {
    mocks.mutationFn = options.mutationFn
    return { isPending: false, mutate: vi.fn() }
  },
}))
vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  removeDomain: mocks.remove,
}))

describe('DomainDeleteDialog', () => {
  it('invalidates the tag and domain queries after a successful delete', async () => {
    mocks.invalidate.mockClear()
    mocks.remove.mockClear()
    renderToStaticMarkup(<DomainDeleteDialog open={false} onOpenChange={vi.fn()} domain={null} />)
    expect(mocks.mutationFn).toBeDefined()
    await mocks.mutationFn?.(42)
    expect(mocks.remove).toHaveBeenCalledWith(42)
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: domainsQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: tagsQueryKey })
  })
})
