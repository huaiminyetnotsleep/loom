import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { AmountCurrencyField } from '../AmountCurrencyField'

const mocks = vi.hoisted(() => ({
  select: undefined as
    { value: string; onValueChange: (value: string) => void; children?: ReactNode } | undefined,
  input: undefined as
    { value: string; onChange: (event: { target: { value: string } }) => void } | undefined,
}))

// 捕获金额输入框的 props，验证原始字符串经回调交给调用方。
vi.mock('@/components/ui/input', () => ({
  Input: (
    props: {
      value: string
      onChange: (event: { target: { value: string } }) => void
    } & Record<string, unknown>,
  ) => {
    mocks.input = props
    return <input {...props} />
  },
}))

// Radix Select 的浮层在静态渲染下不展示，用替身透传结构并记录根级 props 供交互断言。
vi.mock('@/components/ui/select', () => ({
  Select: (props: {
    value: string
    onValueChange: (value: string) => void
    children?: ReactNode
  }) => {
    mocks.select = props
    return <div data-stub="select">{props.children}</div>
  },
  SelectTrigger: (props: {
    id?: string
    children?: ReactNode
    className?: string
    'aria-label'?: string
    'aria-invalid'?: boolean
    'aria-describedby'?: string
  }) => (
    <button
      type="button"
      id={props.id}
      aria-label={props['aria-label']}
      aria-invalid={props['aria-invalid']}
      aria-describedby={props['aria-describedby']}
      className={props.className}
    >
      {props.children}
    </button>
  ),
  SelectValue: ({ children }: { children?: ReactNode }) => (
    <span data-stub="select-value">{children}</span>
  ),
  SelectContent: ({ children }: { children?: ReactNode }) => (
    <div data-stub="select-content">{children}</div>
  ),
  SelectItem: ({ value, children }: { value: string; children?: ReactNode }) => (
    <div data-stub="select-item" data-value={value}>
      {children}
    </div>
  ),
}))

beforeEach(() => {
  mocks.select = undefined
  mocks.input = undefined
})

const renderField = (props: Partial<Parameters<typeof AmountCurrencyField>[0]> = {}): string =>
  renderToStaticMarkup(
    <AmountCurrencyField
      id="domain-form-purchase"
      label="购买金额"
      currencyAriaLabel="购买币种"
      amount="10.44"
      currency="USD"
      onAmountChange={vi.fn()}
      onCurrencyChange={vi.fn()}
      {...props}
    />,
  )

describe('AmountCurrencyField', () => {
  it('associates the visible label with a decimal text input inside one bordered control', () => {
    const markup = renderField()

    expect(markup).toContain('<label')
    expect(markup).toContain('for="domain-form-purchase-amount"')
    expect(markup).toContain('>购买金额</label>')
    expect(markup).toContain('id="domain-form-purchase-amount"')
    expect(markup).toContain('type="text"')
    expect(markup).toMatch(/inputmode="decimal"/i)
    expect(markup).not.toContain('type="number"')
    expect(markup).toContain('value="10.44"')
    // 外框统一负责边框与聚焦光环，内部输入与下拉去掉各自边框。
    expect(markup).toContain('focus-within:border-ring')
    expect(markup).toContain('rounded-none border-0')
    expect(markup).toContain('w-px shrink-0 bg-border')
    expect(markup).not.toContain('aria-invalid="')
    expect(markup).not.toContain('aria-describedby="')
  })

  it('shows only the currency code when collapsed and code plus Chinese name in options', () => {
    const markup = renderField()

    expect(markup).toContain('<span data-stub="select-value">USD</span>')
    const items = Array.from(
      markup.matchAll(/data-stub="select-item" data-value="([A-Z]+)">([^<]+)</g),
      (match) => [match[1], match[2]],
    )
    expect(items).toEqual([
      ['CNY', 'CNY 人民币'],
      ['USD', 'USD 美元'],
      ['HKD', 'HKD 港币'],
      ['EUR', 'EUR 欧元'],
      ['GBP', 'GBP 英镑'],
      ['SGD', 'SGD 新加坡元'],
      ['AUD', 'AUD 澳大利亚元'],
      ['CAD', 'CAD 加拿大元'],
      ['TWD', 'TWD 新台币'],
      ['JPY', 'JPY 日元'],
    ])
  })

  it('names the currency dropdown and forwards only supported currency codes', () => {
    const onCurrencyChange = vi.fn()
    const markup = renderField({ onCurrencyChange })

    expect(markup).toContain('id="domain-form-purchase-currency"')
    expect(markup).toContain('aria-label="购买币种"')
    expect(mocks.select?.value).toBe('USD')

    mocks.select?.onValueChange('EUR')
    expect(onCurrencyChange).toHaveBeenCalledTimes(1)
    expect(onCurrencyChange).toHaveBeenCalledWith('EUR')
    mocks.select?.onValueChange('XXX')
    expect(onCurrencyChange).toHaveBeenCalledTimes(1)
  })

  it('forwards amount edits as raw strings', () => {
    const onAmountChange = vi.fn()
    renderField({ onAmountChange })

    mocks.input?.onChange({ target: { value: ' 12.30 ' } })
    expect(onAmountChange).toHaveBeenCalledTimes(1)
    expect(onAmountChange).toHaveBeenCalledWith(' 12.30 ')
  })

  it('reports an error under the control and marks both inner controls invalid', () => {
    const markup = renderField({ error: '最多保留 2 位小数' })

    expect(markup).toContain('id="domain-form-purchase-error"')
    expect(markup).toContain('最多保留 2 位小数')
    expect(markup).toContain('border-destructive ring-3 ring-destructive/20')
    expect(markup.match(/aria-invalid="true"/g)).toHaveLength(2)
    expect(markup.match(/aria-describedby="domain-form-purchase-error"/g)).toHaveLength(2)
  })
})
