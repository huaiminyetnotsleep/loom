import { useEffect, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { createDomain, domainsQueryKey, updateDomain } from '@/api'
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

  const [values, setValues] = useState<DomainFormValues>({ name: '', expiresOn: '', notes: '' })
  const [message, setMessage] = useState<string | null>(null)

  // 每次打开时按目标域名重置：编辑取当前值（备注 null 显示为空），新建清空；同时清掉上次的错误提示。
  useEffect(() => {
    if (!open) return
    setValues({
      name: domain?.name ?? '',
      expiresOn: domain?.expires_on ?? '',
      notes: domain?.notes ?? '',
    })
    setMessage(null)
  }, [open, domain])

  const mutation = useMutation({
    mutationFn: async (current: DomainFormValues) => {
      const input = toDomainInput(current)
      const row = domain ? await updateDomain(domain.id, input) : await createDomain(input)
      // 列表刷新完成后再关闭对话框，避免焦点还给一行即将变更的旧行。
      await queryClient.invalidateQueries({ queryKey: domainsQueryKey })
      return row
    },
    onSuccess: () => {
      onOpenChange(false)
    },
    onError: (error: unknown) => {
      setMessage(describeApiError(error, API_ERROR_TEXT, '保存失败'))
    },
  })

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    setMessage(null)
    mutation.mutate(values)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>{editing ? '编辑域名' : '新建域名'}</DialogTitle>
          <DialogDescription className="sr-only">填写域名、到期日期与备注</DialogDescription>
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
