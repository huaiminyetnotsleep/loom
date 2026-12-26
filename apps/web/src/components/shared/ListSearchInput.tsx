import { Search, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

export interface ListSearchInputProps {
  /** 输入框 id；各列表用自己的前缀，避免同页出现重复 id。 */
  id: string
  /** 读屏用的搜索范围说明。 */
  label: string
  placeholder: string
  value: string
  onChange: (value: string) => void
  /** 输入框可输入的最大字符数；默认沿用列表搜索框的 100。 */
  maxLength?: number
}

/** 列表工具栏的搜索框：图标、隐藏标签、清除按钮，域名与站点列表共用。 */
export function ListSearchInput({
  id,
  label,
  placeholder,
  value,
  onChange,
  maxLength = 100,
}: ListSearchInputProps) {
  return (
    <div className="relative w-full min-w-0 sm:max-w-xs sm:flex-1">
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
      />
      <Label htmlFor={id} className="sr-only">
        {label}
      </Label>
      <Input
        id={id}
        type="search"
        value={value}
        maxLength={maxLength}
        placeholder={placeholder}
        className="h-9 pr-8 pl-8 sm:h-8"
        onChange={(event) => onChange(event.target.value)}
      />
      {value && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="absolute top-1/2 right-1 -translate-y-1/2 text-muted-foreground hover:text-foreground"
          aria-label="清除搜索"
          onClick={() => onChange('')}
        >
          <X aria-hidden="true" />
        </Button>
      )}
    </div>
  )
}
