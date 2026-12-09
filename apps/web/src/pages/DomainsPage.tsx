import { useQuery } from '@tanstack/react-query'
import { domainsQueryKey, listDomains } from '@/api'
import { DomainCreateForm } from '@/components/domains/DomainCreateForm'
import { DomainTable } from '@/components/domains/DomainTable'

export default function DomainsPage() {
  const domainsQuery = useQuery({
    queryKey: domainsQueryKey,
    queryFn: async () => (await listDomains()).domains,
  })

  return (
    <div className="mx-auto w-full max-w-3xl">
      <DomainCreateForm />
      {domainsQuery.isPending ? (
        <p className="text-muted-foreground">加载中…</p>
      ) : domainsQuery.data && domainsQuery.data.length > 0 ? (
        <DomainTable domains={domainsQuery.data} />
      ) : (
        <p className="rounded-lg border border-dashed p-8 text-center text-muted-foreground">
          暂无域名，添加第一个吧
        </p>
      )}
    </div>
  )
}
