import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { createDomain, domainsQueryKey } from '@/api'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { describeApiError } from '@/lib/api-errors'

const errorText: Record<string, string> = {
  duplicate_name: '该域名已存在',
  invalid_input: '输入无效，请检查域名与日期格式',
}

export function DomainCreateForm() {
  const queryClient = useQueryClient()
  const [name, setName] = useState('')
  const [expiresOn, setExpiresOn] = useState('')
  const [message, setMessage] = useState<string | null>(null)

  const mutation = useMutation({
    mutationFn: createDomain,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: domainsQueryKey })
      setName('')
      setExpiresOn('')
      setMessage(null)
    },
    onError: (error: unknown) => {
      setMessage(describeApiError(error, errorText, '创建失败'))
    },
  })

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    setMessage(null)
    mutation.mutate({ name, expires_on: expiresOn, notes: null })
  }

  return (
    <Card className="mb-6">
      <CardContent>
        <form
          onSubmit={submit}
          className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_10rem_auto] sm:items-end"
        >
          <div className="space-y-1.5">
            <Label htmlFor="domain-name">域名</Label>
            <Input
              id="domain-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="example.com"
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="domain-expires">到期日期</Label>
            <Input
              id="domain-expires"
              type="date"
              value={expiresOn}
              onChange={(event) => setExpiresOn(event.target.value)}
              required
            />
          </div>
          <Button type="submit" disabled={mutation.isPending}>
            {mutation.isPending ? '添加中…' : '添加'}
          </Button>
        </form>
        {message && <p className="mt-3 text-sm text-destructive">{message}</p>}
      </CardContent>
    </Card>
  )
}
