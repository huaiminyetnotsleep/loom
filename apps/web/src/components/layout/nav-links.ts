import { AppWindow, Globe, type LucideIcon } from 'lucide-react'
import { paths } from '@/routes/paths'

export interface NavLink {
  href: string
  label: string
  icon: LucideIcon
}

export interface NavGroup {
  title: string
  items: NavLink[]
}

export const navGroups: NavGroup[] = [
  {
    title: '管理',
    items: [
      { href: paths.home, label: '域名', icon: Globe },
      { href: paths.sites, label: '站点', icon: AppWindow },
    ],
  },
]

export function isActive(pathname: string, href: string): boolean {
  if (href === '/') return pathname === '/'
  return pathname === href || pathname.startsWith(`${href}/`)
}
