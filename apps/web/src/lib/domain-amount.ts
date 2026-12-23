import {
  DOMAIN_AMOUNT_MAX,
  DOMAIN_CURRENCIES,
  DOMAIN_CURRENCY_DECIMALS,
} from '@loom/contracts/domains'
import type { DomainCurrency } from '@loom/contracts/domains'

/** 各币种的中文名（下拉选项展示用）；代码本身与小数位沿用共享契约。 */
export const DOMAIN_CURRENCY_NAMES: Record<DomainCurrency, string> = {
  CNY: '人民币',
  USD: '美元',
  HKD: '港币',
  EUR: '欧元',
  GBP: '英镑',
  SGD: '新加坡元',
  AUD: '澳大利亚元',
  CAD: '加拿大元',
  TWD: '新台币',
  JPY: '日元',
}

/** 判断任意字符串是否是受支持的域名费用币种代码。 */
export function isDomainCurrency(value: string): value is DomainCurrency {
  return DOMAIN_CURRENCIES.some((currency) => currency === value)
}

/** 金额解析结果：成功时是最小货币单位整数（空串为 null），失败时是给用户的提示。 */
export type DomainAmountParseResult =
  { ok: true; amount: number | null } | { ok: false; error: string }

const DECIMAL_PATTERN = /^(\d+)(?:\.(\d+))?$/

/**
 * 解析金额输入框的原始字符串：去首尾空白，空串表示未填写；只接受非负的
 * 十进制数字（不接受正负号、千分位、中间空格或科学计数法）。小数位不允许超过
 * 币种位数（不做静默四舍五入），换算用 BigInt 精确到最小货币单位整数，
 * 超出约定上限时报错。
 */
export function parseDomainAmount(
  input: string,
  currency: DomainCurrency,
): DomainAmountParseResult {
  const trimmed = input.trim()
  if (trimmed === '') return { ok: true, amount: null }
  const match = DECIMAL_PATTERN.exec(trimmed)
  if (!match) return { ok: false, error: '请输入有效的金额，例如 10.44' }
  const whole = match[1]
  const fraction = match[2] ?? ''
  const decimals = DOMAIN_CURRENCY_DECIMALS[currency]
  if (fraction.length > decimals) {
    return {
      ok: false,
      error:
        decimals === 0
          ? `${DOMAIN_CURRENCY_NAMES[currency]}金额不能有小数`
          : `最多保留 ${decimals} 位小数`,
    }
  }
  const paddedFraction = fraction.padEnd(decimals, '0')
  const scaled = BigInt(whole + paddedFraction)
  if (scaled > BigInt(DOMAIN_AMOUNT_MAX)) return { ok: false, error: '金额超出允许的范围' }
  return { ok: true, amount: Number(scaled) }
}

/** 把最小货币单位整数转成回填到输入框的字符串：按币种位数补齐小数（6800 USD → 68.00）。 */
export function formatDomainAmountInput(amount: number, currency: DomainCurrency): string {
  const decimals = DOMAIN_CURRENCY_DECIMALS[currency]
  if (decimals === 0) return String(amount)
  const divisor = 10 ** decimals
  const whole = Math.floor(amount / divisor)
  const fraction = String(amount % divisor).padStart(decimals, '0')
  return `${whole}.${fraction}`
}
