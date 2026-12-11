import { useRef, useState } from 'react'
import type { SiteRow } from '@/api'
import { focusFirstVisible } from '@/lib/focus'
import { Badge } from '@/components/ui/badge'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { NotesDialog } from '@/components/shared/NotesDialog'
import { SiteEmptyState } from './SiteEmptyState'
import { SiteIcon } from './SiteIcon'

export interface SiteTableProps {
  sites: SiteRow[]
  /** 有筛选条件但无结果时为 true，空状态文案随之变化。 */
  filtered?: boolean
  onClearFilters?: () => void
}

/** 站点表格：只读列表，名称链接在新标签页打开，备注在弹窗中查看全文。 */
export function SiteTable({ sites, filtered = false, onClearFilters }: SiteTableProps) {
  const [notesSite, setNotesSite] = useState<SiteRow | null>(null)
  // 备注弹窗没有 DialogTrigger，需要自己记录触发它的备注按钮。
  const notesOpenerRef = useRef<HTMLButtonElement | null>(null)

  const openNotes = (event: React.MouseEvent<HTMLButtonElement>, site: SiteRow) => {
    notesOpenerRef.current = event.currentTarget
    setNotesSite(site)
  }

  // 三种关闭方式（关闭按钮、Esc、遮罩）都会走到这里；原按钮仍可见时把焦点还给它。
  const restoreNotesFocus = (event: Event) => {
    if (focusFirstVisible(notesOpenerRef.current)) {
      event.preventDefault()
    }
  }

  return (
    <div className="overflow-hidden rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>站点</TableHead>
            <TableHead className="min-w-36">分类</TableHead>
            <TableHead className="w-[30%]">备注</TableHead>
            <TableHead className="text-right whitespace-nowrap">状态</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {sites.length === 0 ? (
            <TableRow>
              <TableCell colSpan={4} className="whitespace-normal">
                <SiteEmptyState
                  filtered={filtered}
                  onClearFilters={onClearFilters}
                  className="min-h-36 py-6"
                />
              </TableCell>
            </TableRow>
          ) : (
            sites.map((site) => (
              <TableRow key={site.id}>
                <TableCell className="min-w-48 whitespace-normal">
                  <div className="flex items-center gap-2.5">
                    <SiteIcon site={site} />
                    <div className="flex min-w-0 flex-col">
                      <a
                        href={site.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="max-w-56 truncate font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {site.name}
                      </a>
                      <span
                        className="max-w-56 truncate font-mono text-xs text-muted-foreground"
                        title={site.url}
                      >
                        {site.url}
                      </span>
                    </div>
                  </div>
                </TableCell>
                <TableCell className="max-w-64 whitespace-normal">
                  {site.category ? (
                    <span className="inline-block max-w-full break-all rounded bg-secondary px-1.5 py-0.5 text-[11px] text-secondary-foreground">
                      {site.category}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </TableCell>
                <TableCell className="w-[30%] max-w-64 whitespace-normal">
                  {site.notes ? (
                    <button
                      type="button"
                      aria-label={`查看 ${site.name} 的完整备注`}
                      onClick={(event) => openNotes(event, site)}
                      className="-mx-1.5 -my-1 block w-full max-w-64 cursor-pointer rounded-md px-1.5 py-1 text-left text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    >
                      <p className="line-clamp-2 text-sm wrap-anywhere whitespace-pre-wrap">
                        {site.notes}
                      </p>
                    </button>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </TableCell>
                <TableCell className="text-right whitespace-nowrap">
                  {site.is_active ? (
                    <Badge className="bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400">
                      启用
                    </Badge>
                  ) : (
                    <Badge variant="secondary">已停用</Badge>
                  )}
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
      <NotesDialog
        open={notesSite !== null}
        onOpenChange={(next) => {
          if (!next) setNotesSite(null)
        }}
        title={`备注 · ${notesSite?.name ?? ''}`}
        description="查看该站点的完整备注"
        content={notesSite?.notes ?? null}
        onCloseAutoFocus={restoreNotesFocus}
      />
    </div>
  )
}
