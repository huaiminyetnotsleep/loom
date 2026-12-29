import {
  AppWindow,
  Bell,
  Globe,
  KeyRound,
  ListChecks,
  ScrollText,
  Settings,
  type LucideIcon,
} from 'lucide-react'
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
      { href: paths.accounts, label: '账号', icon: KeyRound },
    ],
  },
  {
    title: '系统',
    items: [
      { href: paths.systemSettings, label: '系统设置', icon: Settings },
      { href: paths.operationLogs, label: '操作日志', icon: ScrollText },
      { href: paths.taskLogs, label: '任务日志', icon: ListChecks },
      { href: paths.notifications, label: '通知设置', icon: Bell },
    ],
  },
]

export function isActive(pathname: string, href: string): boolean {
  if (href === '/') return pathname === '/'
  return pathname === href || pathname.startsWith(`${href}/`)
}
