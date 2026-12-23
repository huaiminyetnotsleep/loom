import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FormErrorMessage } from '../FormErrorMessage'

describe('FormErrorMessage', () => {
  it('renders nothing when the message is missing, null or empty', () => {
    expect(renderToStaticMarkup(<FormErrorMessage />)).toBe('')
    expect(renderToStaticMarkup(<FormErrorMessage message={null} />)).toBe('')
    expect(renderToStaticMarkup(<FormErrorMessage message="" />)).toBe('')
  })

  it('renders a single alert with wrapping text and viewport-aware height limit', () => {
    const markup = renderToStaticMarkup(<FormErrorMessage message="保存失败（unavailable）" />)

    expect(markup.match(/role="alert"/g)).toHaveLength(1)
    expect(markup).toContain('保存失败（unavailable）')
    const tag = markup.match(/<div[^>]*role="alert"[^>]*>/)?.[0] ?? ''
    expect(tag).toContain('max-h-[min(6rem,calc(100dvh_-_10rem))]')
    expect(tag).toContain('overflow-y-auto')
    expect(markup).toContain('wrap-anywhere')
    expect(markup).toContain('whitespace-pre-wrap')
  })

  it('merges the caller className into the alert root', () => {
    const markup = renderToStaticMarkup(
      <FormErrorMessage message="保存失败。" className="custom-error" />,
    )
    const tag = markup.match(/<div[^>]*role="alert"[^>]*>/)?.[0] ?? ''

    expect(tag).toContain('custom-error')
    expect(tag).toContain('bg-destructive/5')
    expect(tag).toContain('max-h-[min(6rem,calc(100dvh_-_10rem))]')
  })
})
