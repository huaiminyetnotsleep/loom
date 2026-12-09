import { useState } from 'react'
import type { ReactNode } from 'react'
import { Link, useLocation } from 'react-router'
import { Menu, PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { paths } from '@/routes/paths'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { ThemeToggle } from '@/components/theme/ThemeToggle'
import { isActive, navGroups } from './nav-links'
import { LogoutButton } from './LogoutButton'
import { SidebarNav } from './SidebarNav'

const SIDEBAR_COLLAPSED_STORAGE_KEY = 'loom-sidebar-collapsed'

function readInitialCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === 'true'
  } catch {
    return false
  }
}

function persistCollapsed(collapsed: boolean) {
  try {
    localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, String(collapsed))
  } catch {
    // localStorage 不可用时忽略写入，折叠状态仅保留在内存中
  }
}

export function BasicLayout({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  const [collapsed, setCollapsed] = useState(readInitialCollapsed)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)

  const activeItem = navGroups
    .flatMap((group) => group.items)
    .find((item) => isActive(pathname, item.href))

  const toggleCollapsed = () => {
    const next = !collapsed
    setCollapsed(next)
    persistCollapsed(next)
  }

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <aside
        className={cn(
          'fixed inset-y-0 left-0 hidden flex-col border-r border-sidebar-border/75 bg-sidebar/90 backdrop-blur-xl transition-[width] duration-200 lg:flex',
          collapsed ? 'w-20' : 'w-56',
        )}
      >
        <Link
          to={paths.home}
          className={cn(
            'flex h-14 shrink-0 items-center border-b border-sidebar-border/75 text-sm font-semibold tracking-tight',
            collapsed ? 'justify-center px-0' : 'px-4',
          )}
        >
          {collapsed ? 'L' : 'Loom'}
        </Link>
        <div className="min-h-0 flex-1 px-3 py-4">
          <SidebarNav collapsed={collapsed} />
        </div>
      </aside>
      <main
        className={cn('transition-[padding] duration-200', collapsed ? 'lg:pl-20' : 'lg:pl-56')}
      >
        <header className="sticky top-0 z-20 border-b border-border/75 bg-background/85 backdrop-blur-xl">
          <div className="flex h-14 items-center justify-between gap-4 px-4 md:px-8">
            <div className="flex min-w-0 items-center gap-3.5">
              <Button
                variant="outline"
                size="icon-sm"
                className="lg:hidden"
                aria-label="打开菜单"
                onClick={() => setMobileNavOpen(true)}
              >
                <Menu aria-hidden="true" />
              </Button>
              <Button
                variant="outline"
                size="icon-sm"
                className="hidden lg:inline-flex"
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
                  <div className="hidden h-5 w-px shrink-0 bg-border/80 sm:block" />
                  <div className="min-w-0">
                    <h1 className="truncate text-sm font-semibold leading-tight tracking-tight">
                      {activeItem.label}
                    </h1>
                    <p className="truncate text-xs leading-tight text-muted-foreground">
                      {activeItem.description}
                    </p>
                  </div>
                </>
              )}
            </div>
            <div className="ml-auto flex shrink-0 items-center gap-2">
              <ThemeToggle />
              <LogoutButton />
            </div>
          </div>
        </header>
        <div className="w-full px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] md:px-8 md:py-6">
          {children}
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
          <Link
            to={paths.home}
            onClick={() => setMobileNavOpen(false)}
            className="flex h-14 shrink-0 items-center border-b border-sidebar-border/75 px-4 text-sm font-semibold tracking-tight"
          >
            Loom
          </Link>
          <div className="min-h-0 flex-1 overflow-y-auto px-3 py-4">
            <SidebarNav onNavigate={() => setMobileNavOpen(false)} />
          </div>
        </SheetContent>
      </Sheet>
    </div>
  )
}
