import { useMutation, useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { domainsQueryKey, listDomains } from '@/api'
import { useAuthStore } from '@/stores/auth'
import { DomainCreateForm } from '@/components/domains/DomainCreateForm'
import { DomainTable } from '@/components/domains/DomainTable'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { paths } from '@/routes/paths'

export default function DomainsPage() {
  const navigate = useNavigate()
  const domainsQuery = useQuery({
    queryKey: domainsQueryKey,
    queryFn: async () => (await listDomains()).domains,
  })

  const logout = useAuthStore((state) => state.logout)
  const logoutMutation = useMutation({
    mutationFn: logout,
    onSuccess: () => navigate(paths.login),
  })

  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <PageHeader
        title="Loom"
        description="域名到期管理"
        actions={
          <Button variant="outline" onClick={() => logoutMutation.mutate()}>
            退出登录
          </Button>
        }
      />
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
    </main>
  )
}
