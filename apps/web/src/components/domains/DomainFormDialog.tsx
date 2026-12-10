import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createDomain, domainsQueryKey, listTags, tagsQueryKey, updateDomain } from '@/api'
import { X } from 'lucide-react'
import { addTag, splitTagInput } from './domain-form'
import type { DomainRow } from '@/api'
import { API_ERROR_TEXT, describeApiError } from '@/lib/api-errors'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { toDomainInput } from './domain-form'
import type { DomainFormValues } from './domain-form'

export interface DomainFormDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 传入时为编辑该域名，缺省为新建。 */
  domain?: DomainRow | null
  /** 对话框关闭动画结束后的回调；用于把焦点还给打开前的元素。 */
  onCloseAutoFocus?: (event: Event) => void
}

export function DomainFormDialog({
  open,
  onOpenChange,
  domain,
  onCloseAutoFocus,
}: DomainFormDialogProps) {
  const queryClient = useQueryClient()
  const editing = domain != null

  const [values, setValues] = useState<DomainFormValues>({
    name: '',
    expiresOn: '',
    registeredOn: '',
    tags: [],
    tagInput: '',
    notes: '',
  })
  const [message, setMessage] = useState<string | null>(null)
  const [tagMessage, setTagMessage] = useState<string | null>(null)
  const [composing, setComposing] = useState(false)
  const tagInputRef = useRef<HTMLInputElement>(null)
  const tagsQuery = useQuery({ queryKey: tagsQueryKey, queryFn: listTags, enabled: open })

  // 每次打开时按目标域名重置：编辑取当前值（备注 null 显示为空），新建清空；同时清掉上次的错误提示。
  useEffect(() => {
    if (!open) return
    setValues({
      name: domain?.name ?? '',
      expiresOn: domain?.expires_on ?? '',
      registeredOn: domain?.registered_on ?? '',
      tags: domain?.tags ?? [],
      tagInput: '',
      notes: domain?.notes ?? '',
    })
    setMessage(null)
    setTagMessage(null)
  }, [open, domain])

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
    onSuccess: () => {
      onOpenChange(false)
    },
    onError: (error: unknown) => {
      setMessage(describeApiError(error, API_ERROR_TEXT, '保存失败'))
    },
  })

  const confirmTag = (value: string) => {
    const result = addTag(values.tags, value)
    if (result.error) {
      setTagMessage(result.error)
      return false
    }
    setValues((prev) => ({ ...prev, tags: result.tags, tagInput: '' }))
    setTagMessage(null)
    return true
  }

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
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
      >
        <DialogHeader>
          <DialogTitle>{editing ? '编辑域名' : '新建域名'}</DialogTitle>
          <DialogDescription className="sr-only">
            填写域名、注册日期、到期日期、标签与备注
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid grid-cols-1 gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="domain-form-name">域名</Label>
            <Input
              id="domain-form-name"
              value={values.name}
              onChange={(event) => setValues((prev) => ({ ...prev, name: event.target.value }))}
              placeholder="example.com"
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="domain-form-registered">注册日期（选填）</Label>
            <Input
              id="domain-form-registered"
              type="date"
              value={values.registeredOn}
              onChange={(event) =>
                setValues((prev) => ({ ...prev, registeredOn: event.target.value }))
              }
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
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="domain-form-tags">标签</Label>
            <div className="flex min-h-10 flex-wrap items-center gap-1.5 rounded-md border border-input bg-transparent px-2 py-1.5 focus-within:ring-2 focus-within:ring-ring/50">
              {values.tags.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex max-w-full items-center gap-1 rounded-md bg-secondary px-2 py-1 text-xs text-secondary-foreground"
                >
                  <span className="break-all">{tag}</span>
                  <button
                    type="button"
                    className="rounded-sm text-muted-foreground hover:text-foreground"
                    aria-label={`移除标签 ${tag}`}
                    onClick={() =>
                      setValues((prev) => ({
                        ...prev,
                        tags: prev.tags.filter((item) => item !== tag),
                      }))
                    }
                  >
                    <X aria-hidden="true" className="size-3.5" />
                  </button>
                </span>
              ))}
              <Input
                ref={tagInputRef}
                id="domain-form-tags"
                value={values.tagInput}
                maxLength={80}
                className="h-7 min-w-24 flex-1 border-0 px-1 shadow-none focus-visible:ring-0"
                placeholder={values.tags.length ? '添加标签…' : '输入标签，回车确认'}
                aria-describedby="domain-tags-help domain-tags-error"
                aria-autocomplete="list"
                onCompositionStart={() => setComposing(true)}
                onCompositionEnd={() => setComposing(false)}
                onChange={(event) => {
                  const { confirmed, remainder } = splitTagInput(event.target.value)
                  if (confirmed.length) {
                    let tags = values.tags
                    for (const tag of confirmed) {
                      const result = addTag(tags, tag)
                      if (result.error) {
                        setTagMessage(result.error)
                        setValues((prev) => ({ ...prev, tagInput: event.target.value }))
                        return
                      }
                      tags = result.tags
                    }
                    setValues((prev) => ({ ...prev, tags, tagInput: remainder }))
                    setTagMessage(null)
                  } else {
                    setValues((prev) => ({ ...prev, tagInput: event.target.value }))
                  }
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !composing && !event.nativeEvent.isComposing) {
                    event.preventDefault()
                    if (values.tagInput.trim()) confirmTag(values.tagInput)
                  } else if (event.key === 'Backspace' && !values.tagInput && values.tags.length) {
                    setValues((prev) => ({ ...prev, tags: prev.tags.slice(0, -1) }))
                  }
                }}
              />
            </div>
            <p id="domain-tags-help" className="text-xs text-muted-foreground">
              最多 10 个标签，每个最多 20 个字符。输入逗号或回车确认。
            </p>
            {tagMessage && (
              <p id="domain-tags-error" role="alert" className="text-sm text-destructive">
                {tagMessage}
              </p>
            )}
            {tagsQuery.isError ? (
              <div className="flex items-center gap-2 text-xs text-destructive" role="alert">
                <span>已有标签加载失败。</span>
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="h-auto p-0"
                  onClick={() => void tagsQuery.refetch()}
                >
                  重试
                </Button>
              </div>
            ) : tagsQuery.data?.tags.length ? (
              <div className="flex flex-wrap gap-1.5" aria-label="已有标签建议">
                {tagsQuery.data.tags
                  .filter(
                    ({ name }) =>
                      name.includes(values.tagInput.trim().toLowerCase()) &&
                      !values.tags.includes(name),
                  )
                  .slice(0, 8)
                  .map(({ name }) => (
                    <button
                      key={name}
                      type="button"
                      className="rounded-md border px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground"
                      onClick={() => confirmTag(name)}
                    >
                      {name}
                    </button>
                  ))}
              </div>
            ) : null}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="domain-form-notes">备注</Label>
            <Textarea
              id="domain-form-notes"
              value={values.notes}
              onChange={(event) => setValues((prev) => ({ ...prev, notes: event.target.value }))}
              maxLength={2000}
              placeholder="可选，比如在哪注册、怎么续费"
            />
          </div>
          {message && <p className="text-sm text-destructive">{message}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              取消
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending ? '保存中…' : editing ? '保存' : '新建'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
