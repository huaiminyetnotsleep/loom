import type { ReactNode } from 'react'
import { Link, useLocation } from 'react-router'
import { paths } from '@/routes/paths'
import { isActive, navGroups } from './nav-links'
import { LogoutButton } from './LogoutButton'
import { SidebarNav } from './SidebarNav'

export function BasicLayout({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  const activeItem = navGroups
    .flatMap((group) => group.items)
    .find((item) => isActive(pathname, item.href))

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <aside className="fixed inset-y-0 left-0 hidden w-56 flex-col border-r border-sidebar-border/75 bg-sidebar/90 backdrop-blur-xl lg:flex">
        <Link
          to={paths.home}
          className="flex h-14 shrink-0 items-center border-b border-sidebar-border/75 px-4 text-sm font-semibold tracking-tight"
        >
          Loom
        </Link>
        <div className="min-h-0 flex-1 px-3 py-4">
          <SidebarNav />
        </div>
      </aside>
      <main className="lg:pl-56">
        <header className="sticky top-0 z-20 border-b border-border/75 bg-background/85 backdrop-blur-xl">
          <div className="flex h-14 items-center justify-between gap-4 px-4 md:px-8">
            {activeItem && (
              <div className="min-w-0">
                <h1 className="truncate text-sm font-semibold leading-tight tracking-tight">
                  {activeItem.label}
                </h1>
                <p className="truncate text-xs leading-tight text-muted-foreground">
                  {activeItem.description}
                </p>
              </div>
            )}
            <div className="ml-auto flex shrink-0 items-center gap-2">
              <LogoutButton />
            </div>
          </div>
        </header>
        <div className="w-full px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] md:px-8 md:py-6">
          {children}
        </div>
      </main>
    </div>
  )
}
