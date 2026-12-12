import type { AccountRow } from '@/api'

/**
 * 行内的展示名称：有名称且与登录账号不同才显示两行；
 * 名称缺失或与登录账号一致时只显示登录账号一次，保留原始大小写与前导零。
 */
export function accountDisplayLabel(account: AccountRow): string | null {
  return account.name && account.name !== account.identifier ? account.name : null
}

/** 行标签：展示名称缺失时退回登录账号，用于 aria-label、提示文案与备注标题。 */
export function accountRowLabel(account: AccountRow): string {
  return accountDisplayLabel(account) ?? account.identifier
}
