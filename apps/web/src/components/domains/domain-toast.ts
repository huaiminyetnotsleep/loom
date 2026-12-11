import { toast } from 'sonner'

/** 与站点一致：成功提示停留 4 秒。 */
const SUCCESS_DURATION = 4000

export function notifyDomainCreated(name: string): void {
  toast.success(`已新建域名「${name}」`, { duration: SUCCESS_DURATION })
}

export function notifyDomainUpdated(name: string): void {
  toast.success(`已保存「${name}」的修改`, { duration: SUCCESS_DURATION })
}

export function notifyDomainDeleted(name: string): void {
  toast.success(`已删除「${name}」`, { duration: SUCCESS_DURATION })
}

export function notifyDomainsBatchDeleted(count: number): void {
  toast.success(`已删除 ${count} 个域名`, { duration: SUCCESS_DURATION })
}
