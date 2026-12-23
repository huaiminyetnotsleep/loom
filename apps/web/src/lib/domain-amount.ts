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

/** 各币种的展示符号（固定映射，不依赖运行环境的区域设置）。 */
export const DOMAIN_CURRENCY_SYMBOLS: Record<DomainCurrency, string> = {
  CNY: '¥',
  USD: '$',
  HKD: 'HK$',
  EUR: '€',
  GBP: '£',
  SGD: 'S$',
  AUD: 'A$',
  CAD: 'CA$',
  TWD: 'NT$',
  JPY: 'JP¥',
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

/**
 * 把最小货币单位整数转成给人看的金额：币种符号加千分位分隔的数字，小数位按币种
 * 补齐（1044 USD → $10.44，6800 CNY → ¥68.00，1500 JPY → JP¥1,500）。全程按
 * 整数的字符串切片换算，不经过浮点除法，金额精确且不依赖运行环境的区域设置。
 */
export function formatDomainAmount(amount: number, currency: DomainCurrency): string {
  const decimals = DOMAIN_CURRENCY_DECIMALS[currency]
  const padded = String(amount).padStart(decimals + 1, '0')
  const whole = padded.slice(0, padded.length - decimals)
  const fraction = decimals === 0 ? '' : `.${padded.slice(-decimals)}`
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `${DOMAIN_CURRENCY_SYMBOLS[currency]}${grouped}${fraction}`
}

/**
 * 域名记录里与费用展示有关的字段子集。刻意不叫 DomainFeeFields：表单组件
 * `components/domains/DomainFeeFields` 用了那个名字，避免同名混淆。
 */
export interface DomainFeeRecord {
  is_free: boolean
  purchase_amount: number | null
  purchase_currency: DomainCurrency | null
  renewal_amount: number | null
  renewal_currency: DomainCurrency | null
}

/** 费用展示结果：免费、未填写（两个金额都为空）或已填写的金额文案。 */
export type DomainFeeDisplay =
  | { kind: 'free' }
  | { kind: 'unset' }
  | { kind: 'paid'; purchase: string | null; renewal: string | null }

/**
 * 按展示规则把域名费用字段转成要显示的内容：免费一律只显示「免费」（即使记录里
 * 带了金额也不展示）；非免费时只格式化有金额且选了币种的项，各自按自己币种的
 * 符号与小数位输出；两个都没填时为未填写；金额为 0 照常输出（$0.00）。
 */
export function resolveDomainFee(fields: DomainFeeRecord): DomainFeeDisplay {
  if (fields.is_free) return { kind: 'free' }
  const purchase =
    fields.purchase_amount !== null && fields.purchase_currency !== null
      ? formatDomainAmount(fields.purchase_amount, fields.purchase_currency)
      : null
  const renewal =
    fields.renewal_amount !== null && fields.renewal_currency !== null
      ? formatDomainAmount(fields.renewal_amount, fields.renewal_currency)
      : null
  if (purchase === null && renewal === null) return { kind: 'unset' }
  return { kind: 'paid', purchase, renewal }
}
