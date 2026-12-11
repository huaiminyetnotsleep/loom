import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { SiteIcon } from '../SiteIcon'

describe('SiteIcon', () => {
  it('always renders the name initial in a rounded square', () => {
    const markup = renderToStaticMarkup(
      <SiteIcon site={{ name: '博客园', url: 'https://example.com', icon_url: null }} />,
    )

    expect(markup).toContain('>博</span>')
    expect(markup).toContain('rounded-md')
    expect(markup).toContain('size-8')
  })

  it('prefers icon_url as the image source', () => {
    const markup = renderToStaticMarkup(
      <SiteIcon
        site={{
          name: 'example',
          url: 'https://example.com',
          icon_url: 'https://cdn.example/icon.png',
        }}
      />,
    )

    expect(markup).toContain('src="https://cdn.example/icon.png"')
    expect(markup).not.toContain('favicon.ico')
  })

  it('falls back to the origin favicon when icon_url is missing', () => {
    const markup = renderToStaticMarkup(
      <SiteIcon site={{ name: 'example', url: 'https://example.com/app', icon_url: null }} />,
    )

    expect(markup).toContain('src="https://example.com/favicon.ico"')
  })

  it('renders no image when there is no icon source', () => {
    const markup = renderToStaticMarkup(
      <SiteIcon site={{ name: 'example', url: 'not a url', icon_url: null }} />,
    )

    expect(markup).not.toContain('<img')
    expect(markup).toContain('E')
  })

  it('marks the image decorative, lazy and referrer-free, hidden until loaded', () => {
    const markup = renderToStaticMarkup(
      <SiteIcon site={{ name: 'example', url: 'https://example.com', icon_url: null }} />,
    )

    expect(markup).toContain('alt=""')
    expect(markup).toContain('loading="lazy"')
    expect(markup).toContain('decoding="async"')
    expect(markup).toContain('referrerPolicy="no-referrer"')
    expect(markup).toContain('opacity-0')
    expect(markup).not.toContain('opacity-100')
  })
})
