import { useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { domainsQueryKey, listDomains } from '@/api'
import type { DomainRow } from '@/api'
import { DomainCardList } from '@/components/domains/DomainCardList'
import { DomainDeleteDialog } from '@/components/domains/DomainDeleteDialog'
import { DomainFormDialog } from '@/components/domains/DomainFormDialog'
import { DomainTable } from '@/components/domains/DomainTable'
import { DomainToolbar } from '@/components/domains/DomainToolbar'

export default function DomainsPage() {
  const domainsQuery = useQuery({
    queryKey: domainsQueryKey,
    queryFn: async () => (await listDomains()).domains,
  })

  // 表单为谁打开：null + 关闭 = 没打开；null + 打开 = 新建；某个域名 = 编辑。
  const [formDomain, setFormDomain] = useState<DomainRow | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  // 删除确认为哪个域名打开；null 表示关闭。
  const [deleteDomain, setDeleteDomain] = useState<DomainRow | null>(null)
  // 打开对话框时拥有焦点的元素，关闭后把焦点还给它；原元素随行删除/列表刷新消失时退回新建按钮。
  const openerRef = useRef<HTMLElement | null>(null)
  const createButtonRef = useRef<HTMLButtonElement | null>(null)

  const captureOpener = () => {
    openerRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
  }

  const openCreate = () => {
    captureOpener()
    setFormDomain(null)
    setFormOpen(true)
  }

  const openEdit = (domain: DomainRow) => {
    captureOpener()
    setFormDomain(domain)
    setFormOpen(true)
  }

  const openDelete = (domain: DomainRow) => {
    captureOpener()
    setDeleteDomain(domain)
  }

  // 状态驱动的对话框没有触发器，Radix 关闭后不会自动恢复焦点，这里手动恢复。
  const restoreFocus = (event: Event) => {
    event.preventDefault()
    const opener = openerRef.current
    // 跨断点后原操作按钮仍连接在 DOM，但会被 hidden 隐藏，不能把焦点送到不可见视图。
    if (opener && opener.isConnected && opener.getClientRects().length > 0) opener.focus()
    else createButtonRef.current?.focus()
  }

  return (
    <div className="w-full">
      <DomainToolbar onCreate={openCreate} createButtonRef={createButtonRef} />
      {domainsQuery.isPending ? (
        <p className="text-muted-foreground">加载中…</p>
      ) : (
        <>
          <div className="lg:hidden">
            <DomainCardList
              domains={domainsQuery.data ?? []}
              onEdit={openEdit}
              onDelete={openDelete}
            />
          </div>
          <div className="hidden lg:block">
            <DomainTable
              domains={domainsQuery.data ?? []}
              onEdit={openEdit}
              onDelete={openDelete}
            />
          </div>
        </>
      )}
      <DomainFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        domain={formDomain}
        onCloseAutoFocus={restoreFocus}
      />
      <DomainDeleteDialog
        domain={deleteDomain}
        open={deleteDomain !== null}
        onOpenChange={(next) => {
          if (!next) setDeleteDomain(null)
        }}
        onCloseAutoFocus={restoreFocus}
      />
    </div>
  )
}
