import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { DomainRow } from '@/api'
import { domainsQueryKey, removeDomain } from '@/api'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { StatusBadge } from './StatusBadge'

export function DomainTable({ domains }: { domains: DomainRow[] }) {
  const queryClient = useQueryClient()

  const removeMutation = useMutation({
    mutationFn: removeDomain,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: domainsQueryKey }),
  })

  return (
    <div className="overflow-hidden rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>域名</TableHead>
            <TableHead>到期日期</TableHead>
            <TableHead>状态</TableHead>
            <TableHead className="w-16" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {domains.map((domain) => (
            <TableRow key={domain.id}>
              <TableCell className="font-mono">{domain.name}</TableCell>
              <TableCell>{domain.expires_on}</TableCell>
              <TableCell>
                <StatusBadge status={domain.status} />
              </TableCell>
              <TableCell className="text-right">
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-destructive hover:text-destructive"
                  onClick={() => {
                    if (window.confirm(`删除 ${domain.name}？`)) removeMutation.mutate(domain.id)
                  }}
                >
                  删除
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
