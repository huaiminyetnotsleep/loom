import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { DomainTagInput } from '../DomainTagInput'

function renderSuggestions(tagInput: string) {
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
    />,
  )
}

describe('DomainTagInput suggestions', () => {
  it('matches non-ASCII characters literally and folds ASCII input case', () => {
    expect(renderSuggestions('Ä')).toContain('>Äabc</button>')
    expect(renderSuggestions('ÄABC')).toContain('>Äabc</button>')
    expect(renderSuggestions('ä')).not.toContain('>Äabc</button>')
  })
})
