import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  createSite,
  listSiteCategories,
  siteCategoriesQueryKey,
  sitesQueryKey,
  updateSite,
} from '@/api'
import type { SiteRow } from '@/api'
import { SITE_NOTES_MAX_LENGTH } from '@loom/contracts/sites'
import { cn } from '@/lib/utils'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { SiteIcon } from './SiteIcon'
import { previewIconUrl, previewSiteUrl } from './site-icon'
import { describeSiteError } from './site-errors'
import { notifySiteCreated, notifySiteUpdated } from './site-toast'
import { initialFormValues, toSiteInput, validateSiteForm } from './site-form'
import type { SiteFormField, SiteFormErrors, SiteFormValues } from './site-form'

/** 字段顺序；提交校验失败时按此顺序聚焦第一个出错的输入框。 */
const FIELD_ORDER: SiteFormField[] = ['name', 'url', 'category', 'iconUrl', 'notes']

/** 预览地址跟随输入的防抖时长；期间不更新预览、不发图片请求。 */
const SITE_PREVIEW_DEBOUNCE_MS = 500

export interface SiteFormDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 传入时为编辑该站点，缺省为新建。 */
  site?: SiteRow | null
  /** 编辑成功后回调更新后的站点；页面借此同步勾选里的名称与网址快照。 */
  onUpdated?: (site: SiteRow) => void
  /** 对话框关闭动画结束后的回调；用于把焦点还给打开前的元素。 */
  onCloseAutoFocus?: (event: Event) => void
}

export function SiteFormDialog({
  open,
  onOpenChange,
  site,
  onUpdated,
  onCloseAutoFocus,
}: SiteFormDialogProps) {
  const queryClient = useQueryClient()
  const editing = site != null

  const [values, setValues] = useState<SiteFormValues>(initialFormValues)
  const [errors, setErrors] = useState<SiteFormErrors>({})
  const [message, setMessage] = useState<string | null>(null)

  const nameRef = useRef<HTMLInputElement>(null)
  const urlRef = useRef<HTMLInputElement>(null)
  const categoryRef = useRef<HTMLInputElement>(null)
  const iconUrlRef = useRef<HTMLInputElement>(null)
  const notesRef = useRef<HTMLTextAreaElement>(null)
  const fieldRefs: Record<SiteFormField, { current: { focus(): void } | null }> = {
    name: nameRef,
    url: urlRef,
    category: categoryRef,
    iconUrl: iconUrlRef,
    notes: notesRef,
  }

  // 分类快捷按钮的数据只在弹窗打开时请求；加载失败时按钮不显示，也不影响填表单。
  const categoriesQuery = useQuery({
    queryKey: siteCategoriesQueryKey,
    queryFn: listSiteCategories,
    enabled: open,
  })

  // 预览用的地址只跟随「停下来」的输入：停止输入 500ms 后才更新，值清空立即更新；
  // 名称不防抖、实时跟随。否则逐字输入时每敲一个字符预览就可能对一个中间地址发图片请求。
  const [debouncedUrl, setDebouncedUrl] = useDebouncedValue(values.url, SITE_PREVIEW_DEBOUNCE_MS)
  const [debouncedIconUrl, setDebouncedIconUrl] = useDebouncedValue(
    values.iconUrl,
    SITE_PREVIEW_DEBOUNCE_MS,
  )

  // 每次打开时按目标站点重置：编辑取当前值，新建清空；同时清掉上次的校验与请求错误。
  useEffect(() => {
    if (!open) return
    const initial = initialFormValues(site)
    setValues(initial)
    // 预览的防抖值直接取本次初始值：打开编辑弹窗时预览立刻是本站点的图标，
    // 也不会把上一次弹窗留下的网址在这 500ms 里闪出来。
    setDebouncedUrl(initial.url.trim())
    setDebouncedIconUrl(initial.iconUrl.trim())
    setErrors({})
    setMessage(null)
    // 初始值在本 effect 里才写入，晚于 Radix 打开时的自动聚焦；等一帧让值先进入 DOM 再聚焦名称输入框。
    const frame = requestAnimationFrame(() => {
      nameRef.current?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [open, site])

  const mutation = useMutation({
    mutationFn: async (current: SiteFormValues) => {
      const input = toSiteInput(current)
      const row = site ? await updateSite(site.id, input) : await createSite(input)
      // 列表与分类列表刷新完成后再关闭对话框，避免焦点还给一行即将变更的旧行。
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: sitesQueryKey }),
        queryClient.invalidateQueries({ queryKey: siteCategoriesQueryKey }),
      ])
      return row
    },
    onSuccess: (row) => {
      if (editing) {
        notifySiteUpdated(row.name)
        onUpdated?.(row)
      } else {
        notifySiteCreated(row.name)
      }
      onOpenChange(false)
    },
    onError: (error: unknown) => {
      setMessage(describeSiteError(error, '保存失败'))
    },
  })

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    const nextErrors = validateSiteForm(values)
    const firstField = FIELD_ORDER.find((field) => nextErrors[field])
    if (firstField) {
      setErrors(nextErrors)
      fieldRefs[firstField].current?.focus()
      return
    }
    setMessage(null)
    mutation.mutate(values)
  }

  // 备注用 maxLength 拦截超长输入，校验函数里的长度规则作为兜底。
  const clearError = (field: SiteFormField) => {
    setErrors((prev) => (prev[field] ? { ...prev, [field]: undefined } : prev))
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        onCloseAutoFocus={onCloseAutoFocus}
        // 保存中不允许 Esc 或点遮罩关闭：迟到的响应会落到下一次打开的表单上。
        onEscapeKeyDown={(event) => {
          if (mutation.isPending) event.preventDefault()
        }}
        onInteractOutside={(event) => {
          if (mutation.isPending) event.preventDefault()
        }}
        className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg md:max-w-xl"
      >
        <div className="shrink-0 border-b border-border/70 px-5 py-4">
          <DialogHeader className="pr-8">
            <DialogTitle>{editing ? '编辑站点' : '新建站点'}</DialogTitle>
            <DialogDescription className="sr-only">
              填写站点名称、网站地址、分类、图标地址与备注
            </DialogDescription>
          </DialogHeader>
        </div>
        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
            <div className="space-y-1.5">
              <Label htmlFor="site-form-name">名称</Label>
              <Input
                id="site-form-name"
                ref={nameRef}
                value={values.name}
                onChange={(event) => {
                  setValues((prev) => ({ ...prev, name: event.target.value }))
                  clearError('name')
                }}
                aria-invalid={errors.name ? true : undefined}
                aria-describedby={errors.name ? 'site-form-name-error' : undefined}
                placeholder="例如 Cloudflare、V2EX"
                className="h-10 sm:h-8"
              />
              {errors.name && (
                <p id="site-form-name-error" className="text-sm text-destructive">
                  {errors.name}
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="site-form-url">网站地址</Label>
              <Input
                id="site-form-url"
                ref={urlRef}
                value={values.url}
                onChange={(event) => {
                  setValues((prev) => ({ ...prev, url: event.target.value }))
                  clearError('url')
                }}
                aria-invalid={errors.url ? true : undefined}
                aria-describedby={errors.url ? 'site-form-url-error' : undefined}
                placeholder="https://example.com"
                className="h-10 sm:h-8"
              />
              {errors.url && (
                <p id="site-form-url-error" className="text-sm text-destructive">
                  {errors.url}
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="site-form-category">分类（选填）</Label>
              <Input
                id="site-form-category"
                ref={categoryRef}
                value={values.category}
                onChange={(event) => {
                  setValues((prev) => ({ ...prev, category: event.target.value }))
                  clearError('category')
                }}
                aria-invalid={errors.category ? true : undefined}
                aria-describedby={errors.category ? 'site-form-category-error' : undefined}
                placeholder="可选，例如 论坛、工具"
                className="h-10 sm:h-8"
              />
              {errors.category && (
                <p id="site-form-category-error" className="text-sm text-destructive">
                  {errors.category}
                </p>
              )}
              {categoriesQuery.data && categoriesQuery.data.categories.length > 0 && (
                <div role="group" className="flex flex-wrap gap-1.5 pt-0.5" aria-label="已建分类">
                  {categoriesQuery.data.categories.map(({ name }) => {
                    const pressed = values.category.trim() === name
                    return (
                      <Button
                        key={name}
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-pressed={pressed}
                        title={name}
                        className={cn(
                          'h-7 max-w-44 px-2.5 text-xs',
                          pressed && 'bg-secondary text-secondary-foreground',
                        )}
                        onClick={() => {
                          setValues((prev) => ({ ...prev, category: name }))
                          clearError('category')
                          categoryRef.current?.focus()
                        }}
                      >
                        <span className="truncate">{name}</span>
                      </Button>
                    )
                  })}
                </div>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="site-form-icon-url">图标地址（选填）</Label>
              <div className="flex items-center gap-2">
                <Input
                  id="site-form-icon-url"
                  ref={iconUrlRef}
                  value={values.iconUrl}
                  onChange={(event) => {
                    setValues((prev) => ({ ...prev, iconUrl: event.target.value }))
                    clearError('iconUrl')
                  }}
                  aria-invalid={errors.iconUrl ? true : undefined}
                  aria-describedby={errors.iconUrl ? 'site-form-icon-url-error' : undefined}
                  placeholder="可选，留空则自动使用网站图标"
                  className="h-10 flex-1 sm:h-8"
                />
                <SiteIcon
                  site={{
                    name: values.name,
                    url: previewSiteUrl(debouncedUrl),
                    icon_url: previewIconUrl(debouncedIconUrl),
                  }}
                />
              </div>
              {errors.iconUrl && (
                <p id="site-form-icon-url-error" className="text-sm text-destructive">
                  {errors.iconUrl}
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="site-form-notes">备注</Label>
              <Textarea
                id="site-form-notes"
                ref={notesRef}
                value={values.notes}
                onChange={(event) => setValues((prev) => ({ ...prev, notes: event.target.value }))}
                maxLength={SITE_NOTES_MAX_LENGTH}
                aria-invalid={errors.notes ? true : undefined}
                aria-describedby={errors.notes ? 'site-form-notes-error' : undefined}
                className="min-h-20 sm:min-h-16"
                placeholder="可选，比如用来做什么、怎么访问"
              />
              {errors.notes && (
                <p id="site-form-notes-error" className="text-sm text-destructive">
                  {errors.notes}
                </p>
              )}
            </div>
            {message && (
              <p role="alert" className="text-sm text-destructive">
                {message}
              </p>
            )}
          </div>
          <div className="grid shrink-0 grid-cols-2 gap-2.5 border-t border-border/70 bg-muted/40 px-5 py-3 sm:flex sm:flex-row sm:justify-end sm:gap-2">
            <Button
              type="button"
              variant="outline"
              className="h-10 w-full touch-manipulation sm:h-8 sm:w-auto"
              disabled={mutation.isPending}
              onClick={() => onOpenChange(false)}
            >
              取消
            </Button>
            <Button
              type="submit"
              className="h-10 w-full touch-manipulation sm:h-8 sm:w-auto"
              disabled={mutation.isPending}
            >
              {mutation.isPending ? '保存中…' : editing ? '保存' : '新建'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
