import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createDomain, domainsQueryKey, listTags, tagsQueryKey, updateDomain } from '@/api'
import { addTag } from './domain-form'
import { DomainTagInput } from './DomainTagInput'
import type { DomainRow } from '@/api'
import { describeDomainError } from './domain-errors'
import { notifyDomainCreated, notifyDomainUpdated } from './domain-toast'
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
import { initialFormValues, toDomainInput } from './domain-form'
import type { DomainFormValues } from './domain-form'

export interface DomainFormDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 传入时为编辑该域名，缺省为新建。 */
  domain?: DomainRow | null
  /** 新建时可传模板域名（“以此新建”）：沿用其域名与日期，标签与备注留空；编辑时忽略。 */
  template?: DomainRow | null
  /** 编辑成功后的最新记录，用于同步已选域名。 */
  onUpdated?: (domain: DomainRow) => void
  /** 对话框关闭动画结束后的回调；用于把焦点还给打开前的元素。 */
  onCloseAutoFocus?: (event: Event) => void
}

export function DomainFormDialog({
  open,
  onOpenChange,
  domain,
  template,
  onUpdated,
  onCloseAutoFocus,
}: DomainFormDialogProps) {
  const queryClient = useQueryClient()
  const editing = domain != null

  const [values, setValues] = useState<DomainFormValues>(initialFormValues)
  const [message, setMessage] = useState<string | null>(null)
  const [tagMessage, setTagMessage] = useState<string | null>(null)
  const tagInputRef = useRef<HTMLInputElement>(null)
  const nameInputRef = useRef<HTMLInputElement>(null)
  const tagsQuery = useQuery({ queryKey: tagsQueryKey, queryFn: listTags, enabled: open })

  // 每次打开时按目标域名重置：编辑取当前值，新建可带模板（“以此新建”）或清空；同时清掉上次的错误提示。
  useEffect(() => {
    if (!open) return
    setValues(initialFormValues(domain, template))
    setMessage(null)
    setTagMessage(null)
    // 初始值在本 effect 里才写入，晚于 Radix 打开时的自动聚焦；等一帧让值先进入 DOM，
    // 再聚焦域名输入框并全选，否则全选会落在写入前的空内容上。
    const frame = requestAnimationFrame(() => {
      const input = nameInputRef.current
      if (!input) return
      input.focus()
      // 只在新建时全选，方便“以此新建”直接输入替换；编辑保留原有聚焦行为。
      if (!domain && input.value) input.select()
    })
    return () => cancelAnimationFrame(frame)
  }, [open, domain, template])

  const mutation = useMutation({
    mutationFn: async (current: DomainFormValues) => {
      const input = toDomainInput(current)
      const row = domain ? await updateDomain(domain.id, input) : await createDomain(input)
      // 列表刷新完成后再关闭对话框，避免焦点还给一行即将变更的旧行。
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: domainsQueryKey }),
        queryClient.invalidateQueries({ queryKey: tagsQueryKey }),
      ])
      return row
    },
    onSuccess: (row) => {
      if (editing) {
        notifyDomainUpdated(row.name)
        onUpdated?.(row)
      } else {
        notifyDomainCreated(row.name)
      }
      onOpenChange(false)
    },
    onError: (error: unknown) => {
      setMessage(describeDomainError(error, '保存失败'))
    },
  })

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    const pendingTag = values.tagInput.trim()
    let tags = values.tags
    if (pendingTag) {
      const result = addTag(tags, pendingTag)
      if (result.error) {
        setTagMessage(result.error)
        tagInputRef.current?.focus()
        return
      }
      tags = result.tags
    }
    setMessage(null)
    mutation.mutate({ ...values, tags, tagInput: '' })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        onCloseAutoFocus={onCloseAutoFocus}
        className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg md:max-w-xl"
      >
        <div className="shrink-0 border-b border-border/70 px-5 py-4">
          <DialogHeader className="pr-8">
            <DialogTitle>{editing ? '编辑域名' : '新建域名'}</DialogTitle>
            <DialogDescription className="sr-only">
              填写域名、注册日期、到期日期、标签与备注
            </DialogDescription>
          </DialogHeader>
        </div>
        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
            <div className="space-y-1.5">
              <Label htmlFor="domain-form-name">域名</Label>
              <Input
                id="domain-form-name"
                ref={nameInputRef}
                value={values.name}
                onChange={(event) => setValues((prev) => ({ ...prev, name: event.target.value }))}
                placeholder="example.com"
                className="h-10 sm:h-8"
                required
              />
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="domain-form-registered">注册日期（选填）</Label>
                <Input
                  id="domain-form-registered"
                  type="date"
                  value={values.registeredOn}
                  onChange={(event) =>
                    setValues((prev) => ({ ...prev, registeredOn: event.target.value }))
                  }
                  className="h-10 sm:h-8"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="domain-form-expires">到期日期</Label>
                <Input
                  id="domain-form-expires"
                  type="date"
                  value={values.expiresOn}
                  onChange={(event) =>
                    setValues((prev) => ({ ...prev, expiresOn: event.target.value }))
                  }
                  className="h-10 sm:h-8"
                  required
                />
              </div>
            </div>
            <DomainTagInput
              tags={values.tags}
              tagInput={values.tagInput}
              error={tagMessage}
              inputRef={tagInputRef}
              suggestions={tagsQuery.data?.tags}
              queryError={tagsQuery.isError}
              onRetry={() => void tagsQuery.refetch()}
              onChange={(tags, tagInput) => setValues((prev) => ({ ...prev, tags, tagInput }))}
              onTagsChange={(tags) => setValues((prev) => ({ ...prev, tags }))}
              onTagInputChange={(tagInput) => setValues((prev) => ({ ...prev, tagInput }))}
              onErrorChange={setTagMessage}
            />
            <div className="space-y-1.5">
              <Label htmlFor="domain-form-notes">备注</Label>
              <Textarea
                id="domain-form-notes"
                value={values.notes}
                onChange={(event) => setValues((prev) => ({ ...prev, notes: event.target.value }))}
                maxLength={2000}
                className="min-h-20 sm:min-h-16"
                placeholder="可选，比如在哪注册、怎么续费"
              />
            </div>
            {message && <p className="text-sm text-destructive">{message}</p>}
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
