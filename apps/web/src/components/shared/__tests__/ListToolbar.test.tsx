import { renderToStaticMarkup } from 'react-dom/server'
import type { RefObject } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ListCreateButton,
  ListToolbar,
  ListToolbarField,
  shouldRestoreToolbarFocus,
} from '../ListToolbar'
import type { ActiveFilterChip } from '../ListFilterChips'

const media = vi.hoisted(() => ({ matches: false, queries: [] as string[] }))

interface CapturedSearchInputProps {
  id?: string
  type?: string
  value?: string
  maxLength?: number
  placeholder?: string
  className?: string
  onCompositionStart?: () => void
  onCompositionEnd?: () => void
  onKeyDown?: unknown
}

const captured = vi.hoisted(() => ({
  searchInput: undefined as CapturedSearchInputProps | undefined,
}))

vi.mock('@/lib/use-media-query', () => ({
  useMediaQuery: (query: string) => {
    media.queries.push(query)
    return media.matches
  },
}))

vi.mock('@/components/ui/input', () => ({
  Input: (props: CapturedSearchInputProps) => {
    captured.searchInput = props
    return (
      <input
        id={props.id}
        type={props.type}
        value={props.value}
        maxLength={props.maxLength}
        placeholder={props.placeholder}
        className={props.className}
        onChange={() => undefined}
      />
    )
  },
}))

const filterButtonRef: RefObject<HTMLButtonElement | null> = { current: null }

function renderToolbar(
  chips: ActiveFilterChip[] = [],
  searchOwnRowOnNarrow = false,
  onSearchCompositionChange: (composing: boolean) => void = vi.fn(),
) {
  return renderToStaticMarkup(
    <ListToolbar
      statusOptions={[
        { value: 'all', label: '全部' },
        { value: 'active', label: '启用' },
      ]}
      statusValue="all"
      onStatusChange={vi.fn()}
      searchId="list-search"
      searchLabel="搜索列表"
      searchPlaceholder="搜索"
      searchValue=""
      onSearchChange={vi.fn()}
      onSearchCompositionChange={onSearchCompositionChange}
      chips={chips}
      onClearAll={vi.fn()}
      filterButtonRef={filterButtonRef}
      searchOwnRowOnNarrow={searchOwnRowOnNarrow}
    >
      <div>右侧操作</div>
    </ListToolbar>,
  )
}

beforeEach(() => {
  media.matches = false
  media.queries = []
  captured.searchInput = undefined
})

describe('ListToolbar', () => {
  it('renders the shared shell with status tabs, search, actions and chips row', () => {
    const markup = renderToolbar([{ key: 'tag', label: '标签', value: 'prod', onRemove: vi.fn() }])

    // 外壳各层容器的类串：窄屏与桌面共用，搜索框的最小宽度放在外层槽位上，
    // 内层搜索框自身可收缩，不会溢出到右侧操作组上。
    expect(markup).toContain('class="mb-4 flex flex-col gap-2.5"')
    expect(markup).toContain('class="flex flex-wrap items-center gap-2"')
    expect(markup).toContain('class="max-w-full sm:order-1"')
    expect(markup).toContain('class="flex w-full items-center gap-2 sm:contents"')
    expect(markup).toContain('class="min-w-0 flex-1 sm:order-2 sm:min-w-36 sm:max-w-xs"')
    expect(markup).toContain('class="flex shrink-0 items-center gap-2 sm:order-3 sm:ml-auto"')
    expect(markup).not.toContain('sm:min-w-48')

    // 第二行 Chips 仍在工具栏末尾。
    expect(markup).toContain('aria-label="已生效筛选"')
    expect(markup).toContain('清除筛选')
  })

  it('forwards composition boundaries from the search input to onSearchCompositionChange', () => {
    const onSearchCompositionChange = vi.fn<(composing: boolean) => void>()
    renderToolbar([], false, onSearchCompositionChange)

    captured.searchInput?.onCompositionStart?.()
    expect(onSearchCompositionChange).toHaveBeenLastCalledWith(true)
    captured.searchInput?.onCompositionEnd?.()
    expect(onSearchCompositionChange).toHaveBeenLastCalledWith(false)
  })

  it('keeps mobile DOM/keyboard order search -> actions -> status, matching its visual order', () => {
    const markup = renderToolbar()
    const search = markup.indexOf('for="list-search"')
    const actions = markup.indexOf('右侧操作')
    const statusTabs = markup.indexOf('aria-label="状态筛选"')

    expect(media.queries).toContain('(min-width: 40rem)')
    expect(search).toBeGreaterThanOrEqual(0)
    expect(search).toBeLessThan(actions)
    expect(actions).toBeLessThan(statusTabs)
    // 只渲染一份交互 DOM，避免重复 id 与双份 Tab 停靠点。
    expect(markup.match(/id="list-search"/g)).toHaveLength(1)
    expect(markup.match(/aria-label="状态筛选"/g)).toHaveLength(1)
  })

  it('keeps sm+ DOM/keyboard order status -> search -> actions, matching the single-row layout', () => {
    media.matches = true
    const markup = renderToolbar()
    const statusTabs = markup.indexOf('aria-label="状态筛选"')
    const search = markup.indexOf('for="list-search"')
    const actions = markup.indexOf('右侧操作')

    expect(statusTabs).toBeGreaterThanOrEqual(0)
    expect(statusTabs).toBeLessThan(search)
    expect(search).toBeLessThan(actions)
    expect(markup.match(/id="list-search"/g)).toHaveLength(1)
    expect(markup.match(/aria-label="状态筛选"/g)).toHaveLength(1)
    expect(markup).not.toContain('tabindex="1"')
  })

  it('renders no chips row when there are no active chips', () => {
    expect(renderToolbar()).not.toContain('aria-label="已生效筛选"')
  })

  it('keeps the default narrow single-row search layout and opts into an own row when requested', () => {
    const defaultMarkup = renderToolbar()
    expect(defaultMarkup).toContain('class="flex w-full items-center gap-2 sm:contents"')
    expect(defaultMarkup).toContain('class="min-w-0 flex-1 sm:order-2 sm:min-w-36 sm:max-w-xs"')
    expect(defaultMarkup).toContain(
      'class="flex shrink-0 items-center gap-2 sm:order-3 sm:ml-auto"',
    )
    expect(defaultMarkup).not.toContain('max-sm:flex-wrap')

    const ownRowMarkup = renderToolbar([], true)
    expect(ownRowMarkup).toContain(
      'class="flex w-full items-center gap-2 sm:contents max-sm:flex-wrap"',
    )
    expect(ownRowMarkup).toContain(
      'class="min-w-0 flex-1 sm:order-2 sm:min-w-36 sm:max-w-xs max-sm:basis-full"',
    )
    expect(ownRowMarkup).toContain(
      'class="flex shrink-0 items-center gap-2 sm:order-3 sm:ml-auto max-sm:ml-auto"',
    )
    // 搜索框仍保持可收缩与原有断点宽度，不引入固定 min-width。
    expect(ownRowMarkup).not.toContain('sm:min-w-48')
  })
})

describe('shouldRestoreToolbarFocus', () => {
  const connected = { isConnected: true }
  const disconnected = { isConnected: false }
  const body = {}
  const active = {}

  it('只在跨断点后焦点落到 body 且原控件仍连接时恢复', () => {
    expect(shouldRestoreToolbarFocus(true, body, body, connected)).toBe(true)
    expect(shouldRestoreToolbarFocus(true, null, body, connected)).toBe(true)
    expect(shouldRestoreToolbarFocus(true, active, body, connected)).toBe(false)
    expect(shouldRestoreToolbarFocus(false, body, body, connected)).toBe(false)
    expect(shouldRestoreToolbarFocus(true, body, body, disconnected)).toBe(false)
    expect(shouldRestoreToolbarFocus(true, body, body, null)).toBe(false)
  })
})

describe('ListToolbarField', () => {
  it('wraps a label and control with the shared spacing', () => {
    expect(
      renderToStaticMarkup(
        <ListToolbarField label="标签">
          <div>控件</div>
        </ListToolbarField>,
      ),
    ).toBe(
      '<div class="space-y-1.5"><p class="text-xs text-muted-foreground">标签</p><div>控件</div></div>',
    )
  })
})

describe('ListCreateButton', () => {
  it('renders the shared create button with the plus icon and label', () => {
    const markup = renderToStaticMarkup(
      <ListCreateButton onClick={vi.fn()}>新建账号</ListCreateButton>,
    )

    expect(markup).toContain('h-9 shrink-0 touch-manipulation px-3 sm:h-8 sm:px-2.5')
    expect(markup).toContain('<svg')
    expect(markup).toContain('aria-hidden="true"')
    expect(markup).toContain('新建账号')
  })
})
