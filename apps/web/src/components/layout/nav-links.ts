import { Globe, type LucideIcon } from 'lucide-react'
import { paths } from '@/routes/paths'

export interface NavLink {
  href: string
  label: string
  description: string
  icon: LucideIcon
}

export interface NavGroup {
  title: string
  items: NavLink[]
}

export const navGroups: NavGroup[] = [
  {
    title: '管理',
    items: [{ href: paths.home, label: '域名', description: '域名到期管理', icon: Globe }],
  },
]

export function isActive(pathname: string, href: string): boolean {
  if (href === '/') return pathname === '/'
  return pathname === href || pathname.startsWith(`${href}/`)
}
