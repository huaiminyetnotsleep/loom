import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FilterableSelectProps } from '@/components/shared/FilterableSelect'

const mocks = vi.hoisted(() => ({
  openReference: null as number | null,
  setOpenReference: vi.fn(),
  captured: undefined as FilterableSelectProps | undefined,
  readBrowserTimeZone: vi.fn(),
}))

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
    useState: () => [mocks.openReference, mocks.setOpenReference],
  }
})

vi.mock('@/lib/browser-time-zone', () => ({
  readBrowserTimeZone: mocks.readBrowserTimeZone,
}))

vi.mock('@/components/shared/FilterableSelect', () => ({
  FilterableSelect: (props: FilterableSelectProps) => {
    mocks.captured = props
    return (
      <div data-testid="select" data-value={props.value ?? ''}>
        {props.options.map((option) => option.label).join('|')}
      </div>
    )
  },
}))

import { TimeZonePicker } from '../TimeZonePicker'

beforeEach(() => {
  mocks.openReference = null
  mocks.setOpenReference.mockReset()
  mocks.captured = undefined
  mocks.readBrowserTimeZone.mockReset()
})

describe('TimeZonePicker', () => {
  it('shows only the selected option before opening and does not build the full catalog', () => {
    const markup = renderToStaticMarkup(
      <TimeZonePicker value="Asia/Shanghai" onValueChange={() => {}} placeholder="请选择时区" />,
    )
    expect(markup).toContain('上海 · Asia/Shanghai')
    expect(markup).not.toContain('Asia/Tokyo')
    expect(mocks.readBrowserTimeZone).not.toHaveBeenCalled()
    expect(mocks.captured?.options).toHaveLength(1)
    expect(mocks.captured?.ariaLabel).toBe('系统时区')
    expect(mocks.captured?.placeholder).toBe('请选择时区')
  })

  it('records the open instant only when the picker opens so options stay fresh per open', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(Date.UTC(2026, 0, 15, 12, 0)))
    renderToStaticMarkup(
      <TimeZonePicker value="Asia/Shanghai" onValueChange={() => {}} placeholder="请选择时区" />,
    )
    mocks.captured?.onOpenChange?.(false)
    expect(mocks.setOpenReference).not.toHaveBeenCalled()
    mocks.captured?.onOpenChange?.(true)
    expect(mocks.setOpenReference).toHaveBeenCalledWith(Date.UTC(2026, 0, 15, 12, 0))
    vi.useRealTimers()
  })

  it('builds the full catalog lazily after opening with browser entry first and never auto-saves', () => {
    mocks.openReference = Date.UTC(2026, 0, 15, 12, 0)
    mocks.readBrowserTimeZone.mockReturnValue('Europe/Paris')
    const onValueChange = vi.fn()
    const markup = renderToStaticMarkup(
      <TimeZonePicker
        value="Asia/Shanghai"
        onValueChange={onValueChange}
        placeholder="请选择时区"
      />,
    )
    expect(markup).toContain('上海 · Asia/Shanghai')
    expect(markup).toContain('Europe/Paris（当前浏览器）')
    expect(markup).toContain('UTC（协调世界时）')
    expect(markup).toContain('东京 · Asia/Tokyo')
    expect(mocks.captured?.options.length ?? 0).toBeGreaterThan(5)
    expect(typeof mocks.captured?.filterOptions).toBe('function')
    const filteredUtc = mocks.captured?.filterOptions?.(mocks.captured.options, 'UTC')
    expect(filteredUtc?.map((option) => option.value)).toEqual(['UTC'])
    const filteredShanghai = mocks.captured?.filterOptions?.(mocks.captured.options, 'UTC+8')
    expect(filteredShanghai?.length ?? 0).toBeGreaterThan(0)
    expect(filteredShanghai?.some((option) => option.label.includes('上海'))).toBe(true)
    expect(filteredShanghai?.every((option) => option.hint === 'UTC+8')).toBe(true)

    mocks.captured?.onValueChange('Europe/Paris')
    expect(onValueChange).toHaveBeenCalledWith('Europe/Paris')
  })

  it('ignores an unrecognizable browser zone when building the catalog', () => {
    mocks.openReference = Date.UTC(2026, 0, 15, 12, 0)
    mocks.readBrowserTimeZone.mockReturnValue('+08:00')
    renderToStaticMarkup(
      <TimeZonePicker value={null} onValueChange={() => {}} placeholder="请选择时区" />,
    )
    const labels = mocks.captured?.options.map((option) => option.label) ?? []
    expect(labels.some((label) => label.includes('+08:00'))).toBe(false)
    expect(labels.some((label) => label.includes('当前浏览器'))).toBe(false)
  })
})
