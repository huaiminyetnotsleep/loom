import type { DomainCurrency } from '@loom/contracts/domains'
import { DOMAIN_CURRENCIES, DOMAIN_CURRENCY_DECIMALS } from '@loom/contracts/domains'
import { cn } from '@/lib/utils'
import { DOMAIN_CURRENCY_NAMES, isDomainCurrency } from '@/lib/domain-amount'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

/**
 * 金额输入框与币种下拉合并在同一个外框里的控件：外框负责边框、圆角与聚焦光环，
 * 内部金额输入无边框，右侧经一条竖分隔线接币种下拉（收起只显示币种代码，
 * 展开每项是代码加中文名）。金额输入用 text + inputMode="decimal"，不用
 * type="number"（避免滚轮误改、科学计数法与本地化小数点）。
 */
export interface AmountCurrencyFieldProps {
  /** 控件根 id 前缀：金额输入为 `${id}-amount`，币种下拉为 `${id}-currency`，错误为 `${id}-error`。 */
  id: string
  /** 金额输入框的可见标签文案。 */
  label: string
  /** 币种下拉的无障碍名称。 */
  currencyAriaLabel: string
  amount: string
  currency: DomainCurrency
  onAmountChange: (amount: string) => void
  onCurrencyChange: (currency: DomainCurrency) => void
  /** 该组（金额或币种）的服务端/前端校验错误；显示在控件下方并标记两个内部控件。 */
  error?: string
}

const CONTROL_CLASSES =
  'flex h-10 items-stretch overflow-hidden rounded-lg border border-input bg-transparent transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30 sm:h-8'
const CONTROL_ERROR_CLASSES =
  'border-destructive ring-3 ring-destructive/20 focus-within:border-destructive focus-within:ring-destructive/20 dark:border-destructive/50 dark:ring-destructive/40'

export function AmountCurrencyField({
  id,
  label,
  currencyAriaLabel,
  amount,
  currency,
  onAmountChange,
  onCurrencyChange,
  error,
}: AmountCurrencyFieldProps) {
  const amountId = `${id}-amount`
  const currencyId = `${id}-currency`
  const errorId = `${id}-error`
  const describedBy = error ? errorId : undefined

  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={amountId}>{label}</Label>
      <div className={cn(CONTROL_CLASSES, error && CONTROL_ERROR_CLASSES)}>
        <Input
          id={amountId}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={amount}
          placeholder={DOMAIN_CURRENCY_DECIMALS[currency] === 0 ? '0' : '0.00'}
          onChange={(event) => onAmountChange(event.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className="h-full w-auto min-w-0 flex-1 rounded-none border-0 bg-transparent px-2.5 py-1 focus-visible:border-0 focus-visible:ring-0 aria-invalid:border-0 aria-invalid:ring-0 dark:bg-transparent dark:aria-invalid:border-0 dark:aria-invalid:ring-0"
        />
        <span aria-hidden="true" className="my-1.5 w-px shrink-0 bg-border" />
        <Select
          value={currency}
          onValueChange={(next) => {
            if (isDomainCurrency(next)) onCurrencyChange(next)
          }}
        >
          <SelectTrigger
            id={currencyId}
            aria-label={currencyAriaLabel}
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy}
            className="h-full shrink-0 rounded-none border-0 bg-transparent px-2.5 py-1 focus-visible:border-0 focus-visible:ring-0 aria-invalid:border-0 aria-invalid:ring-0 dark:bg-transparent dark:aria-invalid:border-0 dark:aria-invalid:ring-0 dark:hover:bg-transparent"
          >
            <SelectValue>{currency}</SelectValue>
          </SelectTrigger>
          <SelectContent className="min-w-40">
            {DOMAIN_CURRENCIES.map((code) => (
              <SelectItem key={code} value={code}>
                {`${code} ${DOMAIN_CURRENCY_NAMES[code]}`}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {error && (
        <p id={errorId} className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
