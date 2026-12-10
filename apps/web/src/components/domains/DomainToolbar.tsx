import { Plus } from 'lucide-react'
import type { Ref } from 'react'
import { Button } from '@/components/ui/button'

/** 域名页顶部工具栏；搜索与筛选将在后续任务加入。 */
export function DomainToolbar({
  onCreate,
  createButtonRef,
}: {
  onCreate: () => void
  /** 新建按钮的 ref；对话框关闭后恢复焦点的兜底目标。 */
  createButtonRef?: Ref<HTMLButtonElement>
}) {
  return (
    <div className="mb-4 flex items-center justify-end gap-2">
      <Button ref={createButtonRef} onClick={onCreate}>
        <Plus aria-hidden="true" />
        新建域名
      </Button>
    </div>
  )
}
