import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { AccountRow } from '@/api'
import {
  AccountRowMenu,
  shouldCloseMenuOnLayoutChange,
  shouldRestoreMenuFocus,
} from '../AccountRowMenu'

const account: AccountRow = {
  id: 1,
  name: 'GitHub 工作号',
  identifier: '007-Dev@example.com',
  email: null,
  tags: [],
  password_location: null,
  notes: null,
  is_active: true,
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
}

const mocks = vi.hoisted(() => ({
  root: undefined as { open?: boolean; onOpenChange?: (open: boolean) => void } | undefined,
  items: [] as { onSelect?: () => void }[],
  content: undefined as { onCloseAutoFocus?: (event: Event) => void } | undefined,
}))

// DropdownMenu 的内容经 Portal 挂载；用替身记录受控 open 与关闭时机。
vi.mock('@/components/ui/dropdown-menu', () => {
  const passthrough =
    (tag: string) =>
    ({ children }: { children?: ReactNode }) => <div data-stub={tag}>{children}</div>
  return {
    DropdownMenu: ({
      open,
      onOpenChange,
      children,
    }: {
      open?: boolean
      onOpenChange?: (open: boolean) => void
      children?: ReactNode
    }) => {
      mocks.root = { open, onOpenChange }
      return <div data-stub="menu">{children}</div>
    },
    DropdownMenuTrigger: passthrough('trigger'),
    DropdownMenuContent: ({
      children,
      onCloseAutoFocus,
    }: {
      children?: ReactNode
      onCloseAutoFocus?: (event: Event) => void
    }) => {
      mocks.content = { onCloseAutoFocus }
      return <div data-stub="content">{children}</div>
    },
    DropdownMenuItem: ({ children, onSelect }: { children?: ReactNode; onSelect?: () => void }) => {
      mocks.items.push({ onSelect })
      return <div data-stub="item">{children}</div>
    },
    DropdownMenuSeparator: passthrough('separator'),
  }
})

const handlers = {
  onCreateFrom: vi.fn(),
  onDelete: vi.fn(),
}

function renderMenu(overrides: Partial<Parameters<typeof AccountRowMenu>[0]> = {}) {
  mocks.root = undefined
  mocks.items = []
  mocks.content = undefined
  return renderToStaticMarkup(
    <AccountRowMenu account={account} rowLabel="GitHub 工作号" {...handlers} {...overrides} />,
  )
}

/** 模拟 menu 关闭时 Radix 触发的自动回焦。 */
function closeMenu() {
  const preventDefault = vi.fn()
  mocks.content?.onCloseAutoFocus?.({ preventDefault } as unknown as Event)
  return preventDefault
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('AccountRowMenu breakpoint behavior', () => {
  it('closes whenever the trigger view becomes hidden', () => {
    expect(shouldCloseMenuOnLayoutChange(true, false)).toBe(true)
    expect(shouldCloseMenuOnLayoutChange(false, false)).toBe(false)
    expect(shouldCloseMenuOnLayoutChange(true, true)).toBe(false)
  })

  it('keeps the menu controlled so a hidden view can force it closed', () => {
    renderMenu({ viewVisible: false })

    expect(mocks.root?.open).toBe(false)
    expect(mocks.root?.onOpenChange).toEqual(expect.any(Function))
  })

  it('closes without triggering create-from or delete', () => {
    renderMenu()
    const preventDefault = closeMenu()

    expect(handlers.onCreateFrom).not.toHaveBeenCalled()
    expect(handlers.onDelete).not.toHaveBeenCalled()
    expect(preventDefault).not.toHaveBeenCalled()
  })

  it('moves focus to the visible fallback when the trigger is gone', () => {
    const fallback = {
      isConnected: true,
      getClientRects: () => ({ length: 1 }),
      focus: vi.fn(),
    }
    renderMenu({ fallbackFocusRef: { current: fallback as unknown as HTMLButtonElement } })

    // 静态渲染拿不到真实触发器 ref，等价于断点切换后触发器随视图隐藏。
    const preventDefault = closeMenu()

    expect(fallback.focus).toHaveBeenCalledTimes(1)
    expect(preventDefault).toHaveBeenCalledTimes(1)
  })

  it('does not steal focus that has already moved to another control', () => {
    const searchInput = { closest: () => null } as unknown as Element
    const menuItem = {
      closest: (selector: string) => (selector === '[role="menu"]' ? ({} as Element) : null),
    } as unknown as Element

    expect(shouldRestoreMenuFocus(null)).toBe(true)
    expect(shouldRestoreMenuFocus(searchInput)).toBe(false)
    expect(shouldRestoreMenuFocus(menuItem)).toBe(true)
  })

  it('still runs a selected action after the menu closes', () => {
    renderMenu()

    mocks.items[0]?.onSelect?.()
    expect(handlers.onCreateFrom).not.toHaveBeenCalled()
    closeMenu()
    expect(handlers.onCreateFrom).toHaveBeenCalledWith(account)
  })
})
