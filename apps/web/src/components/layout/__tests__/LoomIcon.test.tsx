import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LoomIcon } from '../LoomIcon'

describe('LoomIcon', () => {
  it('renders an aria-hidden SVG brand mark with custom classes', () => {
    const markup = renderToStaticMarkup(<LoomIcon className="size-6" />)

    expect(markup).toContain('<svg')
    expect(markup).toContain('aria-hidden="true"')
    expect(markup).toContain('size-6')
    expect(markup).toContain('viewBox="0 0 32 32"')
  })
})
