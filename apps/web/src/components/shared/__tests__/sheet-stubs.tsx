import type { ReactNode } from 'react'

interface StubProps {
  children?: ReactNode
  className?: string
}

/**
 * 详情抽屉测试共用的 Sheet UI 替身：Sheet 依赖 Radix Portal，SSR 替身把打开态的
 * 内容直接渲染出来验证结构与信息完整性。`vi.mock('@/components/ui/sheet', ...)` 的
 * 工厂里动态 import 本对象即可。
 */
export const sheetTestStubs = {
  Sheet: (props: { open: boolean; children?: ReactNode }) =>
    props.open ? <div data-stub="sheet">{props.children}</div> : null,
  SheetContent: (props: StubProps) => <div className={props.className}>{props.children}</div>,
  SheetHeader: (props: StubProps) => <header className={props.className}>{props.children}</header>,
  SheetTitle: (props: StubProps) => <h2 className={props.className}>{props.children}</h2>,
  SheetDescription: (props: StubProps) => <div className={props.className}>{props.children}</div>,
  SheetFooter: (props: StubProps) => <footer className={props.className}>{props.children}</footer>,
}
