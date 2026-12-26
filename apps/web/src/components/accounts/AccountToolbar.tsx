import { useRef } from 'react'
import type { Ref, RefObject } from 'react'
import type { AccountEmailsDto, AccountSitesDto, AccountTagsDto } from '@loom/contracts/accounts'
import { ListFacetSelect } from '@/components/shared/ListFacetSelect'
import { STATUS_OPTIONS } from '@/components/shared/ListStatusTabs'
import { ListFilterPopover } from '@/components/shared/ListFilterPopover'
import { ListCreateButton, ListToolbar, ListToolbarField } from '@/components/shared/ListToolbar'
import type { ActiveFilterChip } from '@/components/shared/ListFilterChips'
import type { AccountActiveFilter } from './account-list-query'

const TAG_PREFIX = 'tag:'
const SITE_PREFIX = 'site:'
const SITE_MISSING_LABEL = '站点（已无账号）'
const EMAIL_PREFIX = 'email:'
const EMAIL_MISSING_LABEL = '邮箱（已无账号）'

export interface AccountToolbarProps {
  searchInput: string
  onSearchChange: (value: string) => void
  onSearchCompositionChange: (composing: boolean) => void
  tag: string | null
  onTagChange: (tag: string | null) => void
  site: number | null
  onSiteChange: (site: number | null) => void
  email: string | null
  onEmailChange: (email: string | null) => void
  active: AccountActiveFilter
  onActiveChange: (active: AccountActiveFilter) => void
  tags: AccountTagsDto['tags']
  sites: AccountSitesDto['sites']
  emails: AccountEmailsDto['emails']
  sitesLoaded: boolean
  emailsLoaded: boolean
  onCreate: () => void
  createButtonRef?: Ref<HTMLButtonElement>
  /** 常驻筛选按钮的 ref；页面点击邮箱筛选时把焦点移到这里。 */
  filterTriggerRef?: RefObject<HTMLButtonElement | null>
}

/** 账号页工具栏：与域名、站点页保持一致的分段状态、搜索、筛选浮层、Chips 与新建入口。 */
export function AccountToolbar({
  searchInput,
  onSearchChange,
  onSearchCompositionChange,
  tag,
  onTagChange,
  site,
  onSiteChange,
  email,
  onEmailChange,
  active,
  onActiveChange,
  tags,
  sites,
  emails,
  sitesLoaded,
  emailsLoaded,
  onCreate,
  createButtonRef,
  filterTriggerRef,
}: AccountToolbarProps) {
  const fallbackFilterTriggerRef = useRef<HTMLButtonElement | null>(null)
  const filterButtonRef = filterTriggerRef ?? fallbackFilterTriggerRef
  const siteOptions = sites.map(({ id, name, count }) => ({ name, count, value: String(id) }))
  const selectedSite = site === null ? undefined : sites.find((item) => item.id === site)
  const siteValue = site === null ? null : String(site)
  const siteMissing = site !== null && selectedSite === undefined && sitesLoaded
  const siteChipValue = selectedSite
    ? selectedSite.name
    : siteMissing
      ? SITE_MISSING_LABEL
      : site !== null
        ? `#${site}`
        : null

  const emailOptions = emails.map(({ email: name, count }) => ({
    name,
    count,
    value: name.toLowerCase(),
  }))
  const selectedEmailOption =
    email === null ? undefined : emailOptions.find((option) => option.value === email)
  const emailMissing = email !== null && selectedEmailOption === undefined && emailsLoaded
  const emailChipValue = selectedEmailOption
    ? selectedEmailOption.name
    : emailMissing
      ? EMAIL_MISSING_LABEL
      : email

  const chips: ActiveFilterChip[] = []
  if (tag !== null) {
    chips.push({ key: 'tag', label: '标签', value: tag, onRemove: () => onTagChange(null) })
  }
  if (site !== null && siteChipValue !== null) {
    chips.push({
      key: 'site',
      label: '站点',
      value: siteChipValue,
      onRemove: () => onSiteChange(null),
    })
  }
  if (email !== null && emailChipValue !== null) {
    chips.push({
      key: 'email',
      label: '邮箱',
      value: emailChipValue,
      onRemove: () => onEmailChange(null),
    })
  }

  const clearFacetFilters = () => {
    onTagChange(null)
    onSiteChange(null)
    onEmailChange(null)
  }

  return (
    <ListToolbar
      statusOptions={STATUS_OPTIONS}
      statusValue={active}
      onStatusChange={onActiveChange}
      searchId="account-search"
      searchLabel="搜索账号名称、登录账号、邮箱或备注"
      searchPlaceholder="搜索名称、登录账号、邮箱或备注"
      searchValue={searchInput}
      onSearchChange={onSearchChange}
      onSearchCompositionChange={onSearchCompositionChange}
      chips={chips}
      onClearAll={clearFacetFilters}
      filterButtonRef={filterButtonRef}
    >
      <ListFilterPopover
        title="筛选"
        activeCount={chips.length}
        onReset={clearFacetFilters}
        triggerRef={filterButtonRef}
      >
        <ListToolbarField label="标签">
          <ListFacetSelect
            prefix={TAG_PREFIX}
            options={tags}
            value={tag}
            onChange={onTagChange}
            allLabel="全部标签"
            ariaLabel="标签筛选"
          />
        </ListToolbarField>

        <ListToolbarField label="站点">
          <ListFacetSelect
            prefix={SITE_PREFIX}
            options={siteOptions}
            value={siteValue}
            onChange={(next) => onSiteChange(next === null ? null : Number(next))}
            allLabel="全部站点"
            ariaLabel="站点筛选"
            missingLabel={siteChipValue ?? undefined}
          />
        </ListToolbarField>

        <ListToolbarField label="邮箱">
          <ListFacetSelect
            prefix={EMAIL_PREFIX}
            options={emailOptions}
            value={email}
            onChange={onEmailChange}
            allLabel="全部邮箱"
            ariaLabel="邮箱筛选"
            missingLabel={emailChipValue ?? undefined}
          />
        </ListToolbarField>
      </ListFilterPopover>

      <ListCreateButton onClick={onCreate} buttonRef={createButtonRef}>
        新建账号
      </ListCreateButton>
    </ListToolbar>
  )
}
