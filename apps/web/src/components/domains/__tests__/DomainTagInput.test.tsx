import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { DomainTagInput } from '../DomainTagInput'

function renderSuggestions(
  tagInput: string,
  overrides: Partial<Parameters<typeof DomainTagInput>[0]> = {},
) {
  return renderToStaticMarkup(
    <DomainTagInput
      tags={[]}
      tagInput={tagInput}
      error={null}
      inputRef={null}
      suggestions={[{ name: 'Äabc' }, { name: 'other' }]}
      queryError={false}
      onRetry={vi.fn()}
      onChange={vi.fn()}
      onTagsChange={vi.fn()}
      onTagInputChange={vi.fn()}
      onErrorChange={vi.fn()}
      {...overrides}
    />,
  )
}

describe('DomainTagInput suggestions', () => {
  it('matches non-ASCII characters literally and folds ASCII input case', () => {
    expect(renderSuggestions('Ä')).toContain('>Äabc</button>')
    expect(renderSuggestions('ÄABC')).toContain('>Äabc</button>')
    expect(renderSuggestions('ä')).not.toContain('>Äabc</button>')
  })

  it('shows a compact retry bar and hides suggestions when tag candidates fail', () => {
    const markup = renderSuggestions('', { queryError: true })

    expect(markup).toContain('role="alert"')
    expect(markup).toContain('已有标签加载失败。')
    expect(markup).toContain('bg-destructive/5')
    expect(markup).toContain('重试')
    expect(markup).not.toContain('aria-label="已有标签建议"')
  })

  it('keeps the retry bar visible with retrying semantics while a no-cache retry is in flight', () => {
    const markup = renderSuggestions('', { queryError: false, retrying: true })

    expect(markup).toContain('role="alert"')
    expect(markup).toContain('已有标签加载失败。')
    expect(markup).toContain('aria-disabled="true"')
    expect(markup).toContain('aria-busy="true"')
    expect(markup).not.toContain('aria-label="已有标签建议"')
    expect(markup).not.toContain('disabled=""')
  })
})
