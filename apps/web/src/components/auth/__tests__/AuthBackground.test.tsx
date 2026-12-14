import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { AuthBackground } from '../AuthBackground'

function render(topRight?: string) {
  return renderToStaticMarkup(
    <AuthBackground topRight={topRight}>
      <main>登录表单占位</main>
    </AuthBackground>,
  )
}

describe('AuthBackground 结构', () => {
  it('渲染子内容', () => {
    expect(render()).toContain('登录表单占位')
  })

  it('传入 topRight 时渲染右上角槽位', () => {
    expect(render()).not.toContain('sm:top-8')
    expect(render('槽位按钮')).toContain('槽位按钮')
    expect(render('槽位按钮')).toContain('sm:top-8')
  })

  it('装饰层对辅助技术隐藏且不拦截指针', () => {
    const markup = render()
    expect(markup).toContain('aria-hidden="true"')
    expect(markup).toContain('pointer-events-none')
  })

  it('容器撑满视口并裁剪溢出', () => {
    const markup = render()
    expect(markup).toContain('min-h-dvh')
    expect(markup).toContain('overflow-hidden')
  })

  it('包含静态网格与光晕装饰层', () => {
    const markup = render()
    expect(markup).toContain('bg-[linear-gradient(to_right')
    expect(markup).toContain('opacity-45')
    expect(markup).toContain('blur-3xl')
    expect(markup.match(/blur-3xl/g)).toHaveLength(2)
  })

  it('默认渲染指针跟随层，透明度交给 CSS 变量', () => {
    const markup = render()
    expect(markup).toContain('var(--pointer-active, 0)')
    expect(markup).toContain('opacity-[0.14]')
    expect(markup).toContain('dark:opacity-[0.2]')
  })

  it('主内容包在内容引用容器里，宽度与登录页 main 一致', () => {
    expect(render()).toContain('max-w-[380px]')
  })

  it('贪吃蛇由客户端驱动，SSR 首屏不渲染蛇节点', () => {
    const markup = render()
    expect(markup).not.toContain('data-snake-food')
    expect(markup).not.toContain('data-snake-head')
    expect(markup).not.toContain('data-snake-segment')
  })
})
