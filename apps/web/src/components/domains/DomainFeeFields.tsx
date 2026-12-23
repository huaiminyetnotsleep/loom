import type { DomainCurrency } from '@loom/contracts/domains'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { AmountCurrencyField } from './AmountCurrencyField'
import type { DomainFeeErrors, DomainFeeGroup, DomainFormValues } from './domain-form'

export interface DomainFeeFieldsProps {
  /** 表单里的免费状态与四个费用草稿。 */
  values: Pick<
    DomainFormValues,
    'isFree' | 'purchaseAmount' | 'purchaseCurrency' | 'renewalAmount' | 'renewalCurrency'
  >
  /** 购买/续费各组的校验或 400 文案。 */
  errors: DomainFeeErrors
  /** 是否显示「保存后将清除已填写的购买及续费金额。」弱提示（仅编辑已存金额且打开了免费时由外层决定）。 */
  showFreeHint: boolean
  onFreeChange: (isFree: boolean) => void
  onAmountChange: (group: DomainFeeGroup, amount: string) => void
  onCurrencyChange: (group: DomainFeeGroup, currency: DomainCurrency) => void
}

const FREE_HINT_ID = 'domain-form-free-hint'

/**
 * 域名表单的费用区域：标题行左侧「费用信息（选填）」、右侧「免费域名」开关；
 * 免费开启时不渲染两个金额控件（不占位、不进 Tab 顺序），草稿仍保留在表单状态里。
 * 非免费时购买与续费按 DOM 顺序先后排列：窄屏上下、宽屏左右并排。
 */
export function DomainFeeFields({
  values,
  errors,
  showFreeHint,
  onFreeChange,
  onAmountChange,
  onCurrencyChange,
}: DomainFeeFieldsProps) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-3">
        <div className="text-sm leading-none font-medium">费用信息（选填）</div>
        <div className="flex items-center gap-2">
          <Label htmlFor="domain-form-free">免费域名</Label>
          <Switch
            id="domain-form-free"
            checked={values.isFree}
            onCheckedChange={onFreeChange}
            aria-label="免费域名"
            aria-describedby={showFreeHint ? FREE_HINT_ID : undefined}
          />
        </div>
      </div>
      {showFreeHint && (
        <p id={FREE_HINT_ID} className="text-xs text-muted-foreground">
          保存后将清除已填写的购买及续费金额。
        </p>
      )}
      {!values.isFree && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <AmountCurrencyField
            id="domain-form-purchase"
            label="购买金额"
            currencyAriaLabel="购买币种"
            amount={values.purchaseAmount}
            currency={values.purchaseCurrency}
            error={errors.purchase}
            onAmountChange={(amount) => onAmountChange('purchase', amount)}
            onCurrencyChange={(currency) => onCurrencyChange('purchase', currency)}
          />
          <AmountCurrencyField
            id="domain-form-renewal"
            label="续费金额"
            currencyAriaLabel="续费币种"
            amount={values.renewalAmount}
            currency={values.renewalCurrency}
            error={errors.renewal}
            onAmountChange={(amount) => onAmountChange('renewal', amount)}
            onCurrencyChange={(currency) => onCurrencyChange('renewal', currency)}
          />
        </div>
      )}
    </div>
  )
}
