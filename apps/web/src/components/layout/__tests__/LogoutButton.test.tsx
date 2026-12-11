import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { LogoutButton } from '../LogoutButton'

describe('LogoutButton', () => {
  it('renders an icon trigger with accessible label and tooltip hook without immediate logout text', () => {
    const queryClient = new QueryClient()
    const markup = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <LogoutButton />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(markup).toContain('aria-label="退出登录"')
    expect(markup).toContain('data-slot="tooltip-trigger"')
    expect(markup).toContain('<svg')
    expect(markup).not.toContain('>退出登录<')
  })
})
