import { notifySuccess } from '@/components/shared/app-toast'

export function notifyDomainCreated(name: string): void {
  notifySuccess(`已新建域名「${name}」`)
}

export function notifyDomainUpdated(name: string): void {
  notifySuccess(`已保存「${name}」的修改`)
}

export function notifyDomainDeleted(name: string): void {
  notifySuccess(`已删除「${name}」`)
}

export function notifyDomainsBatchDeleted(count: number): void {
  notifySuccess(`已删除 ${count} 个域名`)
}
