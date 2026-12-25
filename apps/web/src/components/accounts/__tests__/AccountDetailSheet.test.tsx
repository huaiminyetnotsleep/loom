import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { makeAccount } from './account-fixture'
import { AccountDetailSheet } from '../AccountDetailSheet'

vi.mock('@/components/ui/sheet', async () => {
  const { sheetTestStubs } = await import('@/components/shared/__tests__/sheet-stubs')
  return sheetTestStubs
})

const account = makeAccount({
  id: 1,
  name: 'GitHub 工作号',
  identifier: '007-Dev@example.com',
  email: 'dev@example.com',
  tags: ['work', '代码托管'],
  sites: [{ id: 1, name: 'GitHub' }],
  password_location: '1Password / 工作保险库',
  notes: '完整账号备注\n第二行',
  is_active: true,
})

describe('AccountDetailSheet', () => {
  it('renders nothing when closed', () => {
    const markup = renderToStaticMarkup(
      <AccountDetailSheet
        account={null}
        onOpenChange={vi.fn()}
        onToggleActive={vi.fn()}
        onEmailFilter={vi.fn()}
        onEdit={vi.fn()}
        onCreateFrom={vi.fn()}
        onDelete={vi.fn()}
      />,
    )
    expect(markup).toBe('')
  })

  it('shows full account metadata including email, vault location, sites, tags and notes', () => {
    const markup = renderToStaticMarkup(
      <AccountDetailSheet
        account={account}
        onOpenChange={vi.fn()}
        onToggleActive={vi.fn()}
        onEmailFilter={vi.fn()}
        onEdit={vi.fn()}
        onCreateFrom={vi.fn()}
        onDelete={vi.fn()}
      />,
    )

    expect(markup).toContain('GitHub 工作号')
    expect(markup).toContain('007-Dev@example.com')
    expect(markup).toContain('dev@example.com')
    expect(markup).toContain('1Password / 工作保险库')
    expect(markup).toContain('GitHub')
    expect(markup).toContain('work')
    expect(markup).toContain('代码托管')
    expect(markup).toContain('完整账号备注\n第二行')
    expect(markup).toContain('以此新建')
    expect(markup).toContain('编辑')
    expect(markup).toContain('删除')
  })

  it('bounds the header for a very long identifier while keeping the full title and copy target', () => {
    const longIdentifier = 'u'.repeat(254)
    const markup = renderToStaticMarkup(
      <AccountDetailSheet
        account={makeAccount({ id: 2, name: null, identifier: longIdentifier })}
        onOpenChange={vi.fn()}
        onToggleActive={vi.fn()}
        onEmailFilter={vi.fn()}
        onEdit={vi.fn()}
        onCreateFrom={vi.fn()}
        onDelete={vi.fn()}
      />,
    )

    const headerClass = /<header class="([^"]+)">/.exec(markup)?.[1] ?? ''
    expect(headerClass).toContain('max-h-[min(12rem,calc(100dvh_-_10rem))]')
    expect(headerClass).toContain('shrink-0')
    expect(headerClass).toContain('overflow-y-auto')
    expect(markup).toContain('<div class="flex items-start gap-2">')
    expect(markup).toContain(
      `<h2 class="min-w-0 break-all text-base font-semibold">${longIdentifier}</h2>`,
    )
    expect(markup).toContain(`aria-label="复制 ${longIdentifier} 的登录账号"`)
  })

  it('lets a long email shrink and truncate without pushing out the copy button', () => {
    const longIdentifier = 'u'.repeat(254)
    const longEmail = `${'a'.repeat(242)}@example.com`
    const markup = renderToStaticMarkup(
      <AccountDetailSheet
        account={makeAccount({ id: 3, name: null, identifier: longIdentifier, email: longEmail })}
        onOpenChange={vi.fn()}
        onToggleActive={vi.fn()}
        onEmailFilter={vi.fn()}
        onEdit={vi.fn()}
        onCreateFrom={vi.fn()}
        onDelete={vi.fn()}
      />,
    )

    expect(markup).toContain('<div class="inline-flex max-w-full items-center gap-1">')
    const emailButtonTag = markup.match(/<button[^>]*aria-label="按邮箱 [^"]*"[^>]*>/)?.[0] ?? ''
    const emailButtonClasses = /class="([^"]*)"/.exec(emailButtonTag)?.[1].split(' ') ?? []
    expect(emailButtonClasses).toContain('shrink')
    expect(emailButtonClasses).not.toContain('shrink-0')
    expect(emailButtonClasses).toContain('min-w-0')
    expect(markup).toContain(`title="${longEmail}"`)
    expect(markup).toContain(`aria-label="按邮箱 ${longEmail} 筛选"`)
    expect(markup).toContain(`<span class="min-w-0 truncate">${longEmail}</span>`)

    const copyButtonTag =
      markup.match(
        new RegExp(`<button[^>]*aria-label="复制 ${longIdentifier} 的绑定邮箱"[^>]*>`),
      )?.[0] ?? ''
    expect(/class="([^"]*)"/.exec(copyButtonTag)?.[1].split(' ')).toContain('shrink-0')
  })
})
