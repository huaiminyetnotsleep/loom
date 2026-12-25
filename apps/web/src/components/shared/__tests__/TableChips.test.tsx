import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { TableChips } from '../TableChips'

function renderChips(labels: string[], maxVisible?: number) {
  return renderToStaticMarkup(
    <TooltipProvider>
      <TableChips
        items={labels.map((label) => ({ key: label, label }))}
        ariaLabel="test 的标签"
        overflowLabel={(count) => `test 还有 ${count} 个标签`}
        maxVisible={maxVisible}
      />
    </TooltipProvider>,
  )
}

describe('TableChips', () => {
  it('renders up to maxVisible chips on a single non-wrapping line without overflow indicator', () => {
    const markup = renderChips(['prod', '长标签内容'])

    expect(markup).toContain('flex-nowrap')
    expect(markup).toContain('aria-label="test 的标签"')
    expect(markup).toContain('title="prod"')
    expect(markup).toContain('title="长标签内容"')
    expect(markup).toContain('truncate')
    expect(markup).not.toContain('还有')
  })

  it('collapses extra chips into a +N pill with accessible overflow label', () => {
    const markup = renderChips(['a', 'b', 'c', 'd'])

    expect(markup).toContain('>a</span>')
    expect(markup).toContain('>b</span>')
    expect(markup).not.toContain('>c</span>')
    expect(markup).toContain('>+2</span>')
    expect(markup).toContain('aria-label="test 还有 2 个标签"')
  })
})
