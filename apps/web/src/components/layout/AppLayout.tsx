import { useState } from 'react'
import { Link, Outlet, useLocation } from 'react-router'
import { Menu, PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { paths } from '@/routes/paths'
import { cn } from '@/lib/utils'
import { readStoredValue, writeStoredValue } from '@/lib/storage'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { ThemeToggle } from '@/components/theme/ThemeToggle'
import { isActive, navGroups } from './nav-links'
import { LogoutButton } from './LogoutButton'
import { LoomIcon } from './LoomIcon'
import { SidebarNav } from './SidebarNav'

const SIDEBAR_COLLAPSED_STORAGE_KEY = 'loom-sidebar-collapsed'

function BrandLink({
  collapsed = false,
  onNavigate,
}: {
  collapsed?: boolean
  onNavigate?: () => void
}) {
  return (
    <Link
      to={paths.home}
      onClick={onNavigate}
      aria-label={collapsed ? 'Loom' : undefined}
      className={cn(
        'flex h-(--loom-header-height) shrink-0 items-center border-b border-sidebar-border/75 text-sm font-semibold tracking-tight',
        collapsed ? 'justify-center px-0' : 'gap-2.5 px-4',
      )}
    >
      <LoomIcon className={collapsed ? 'size-7' : 'size-6'} />
      {!collapsed && <span>Loom</span>}
    </Link>
  )
}

export function AppLayout() {
  const { pathname } = useLocation()
  const [collapsed, setCollapsed] = useState(
    () => readStoredValue(SIDEBAR_COLLAPSED_STORAGE_KEY) === 'true',
  )
  const [mobileNavOpen, setMobileNavOpen] = useState(false)

  const activeItem = navGroups
    .flatMap((group) => group.items)
    .find((item) => isActive(pathname, item.href))

  const toggleCollapsed = () => {
    const next = !collapsed
    setCollapsed(next)
    writeStoredValue(SIDEBAR_COLLAPSED_STORAGE_KEY, String(next))
  }

  return (
    // 侧栏宽度在本元素单点定义（--sidebar-width），aside 宽度与 main 左缩进都引用它，
    // 调整宽度时不会出现两处类名失配。
    // --loom-header-height、--loom-header-flow 与 --loom-content-padding 同理：
    // 列表页的表格视图（components/shared/list-layout.ts）用它们计算「视口减去外壳」的
    // 可用高度。header 自身带 1px border-b，文档流里占 3.5rem + 1px，故另派生 --loom-header-flow。
    <div
      data-collapsed={collapsed || undefined}
      className="min-h-dvh bg-background text-foreground [--sidebar-width:14rem] [--loom-header-height:3.5rem] [--loom-header-flow:calc(var(--loom-header-height)_+_1px)] [--loom-content-padding:1.5rem] data-[collapsed=true]:[--sidebar-width:5rem]"
    >
      <aside className="fixed inset-y-0 left-0 hidden w-(--sidebar-width) flex-col border-r border-sidebar-border/75 bg-sidebar/90 backdrop-blur-xl transition-[width] duration-200 lg:flex">
        <BrandLink collapsed={collapsed} />
        <div className="min-h-0 flex-1 px-3 py-4">
          <SidebarNav collapsed={collapsed} />
        </div>
      </aside>
      <main className="transition-[padding] duration-200 lg:pl-(--sidebar-width)">
        <header className="sticky top-0 z-20 border-b border-border/75 bg-background/85 backdrop-blur-xl">
          <div className="flex h-(--loom-header-height) items-center justify-between gap-4 px-4 md:px-8">
            <div className="flex min-w-0 items-center gap-2.5">
              <Button
                variant="ghost"
                size="icon-sm"
                className="-ml-1.5 text-muted-foreground hover:text-foreground lg:hidden"
                aria-label="打开菜单"
                onClick={() => setMobileNavOpen(true)}
              >
                <Menu aria-hidden="true" />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                className="-ml-1.5 hidden text-muted-foreground hover:text-foreground lg:inline-flex"
                aria-label={collapsed ? '展开菜单' : '收起菜单'}
                onClick={toggleCollapsed}
              >
                {collapsed ? (
                  <PanelLeftOpen aria-hidden="true" />
                ) : (
                  <PanelLeftClose aria-hidden="true" />
                )}
              </Button>
              {activeItem && (
                <>
                  <div className="h-4 w-px shrink-0 bg-border/80" aria-hidden="true" />
                  <h1 className="min-w-0 truncate text-sm font-medium tracking-tight text-foreground">
                    {activeItem.label}
                  </h1>
                </>
              )}
            </div>
            <div className="ml-auto flex shrink-0 items-center gap-2">
              <ThemeToggle />
              <LogoutButton />
            </div>
          </div>
        </header>
        <div className="w-full px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] md:px-8 md:py-(--loom-content-padding)">
          <Outlet />
        </div>
      </main>
      <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
        <SheetContent
          side="left"
          aria-describedby={undefined}
          className="data-[side=left]:w-72 gap-0 bg-sidebar/95 p-0 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl data-[side=left]:sm:max-w-none"
        >
          <SheetHeader className="sr-only">
            <SheetTitle>导航菜单</SheetTitle>
          </SheetHeader>
          <BrandLink onNavigate={() => setMobileNavOpen(false)} />
          <div className="min-h-0 flex-1 px-3 py-4">
            <SidebarNav onNavigate={() => setMobileNavOpen(false)} />
          </div>
        </SheetContent>
      </Sheet>
    </div>
  )
}
