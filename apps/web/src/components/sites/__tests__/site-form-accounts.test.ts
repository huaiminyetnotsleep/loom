import { describe, expect, it } from 'vitest'
import { SITE_ACCOUNTS_MAX_ITEMS } from '@loom/contracts/sites'
import type { AccountRow } from '@/api'
import {
  addableSiteAccounts,
  canAddSiteAccount,
  canManageSiteAccounts,
  initialSiteAccountIds,
  isSiteAccountsQueryFresh,
  planSiteSave,
  planSiteSubmit,
  sameSiteAccountSet,
  siteAccountChips,
  siteAccountRosterChanged,
  siteAccountsQueryStatus,
  withCreatedSiteAccount,
} from '../site-form-accounts'

function makeAccount(overrides: Partial<AccountRow>): AccountRow {
  return {
    id: 1,
    name: null,
    identifier: 'account@example.com',
    email: null,
    tags: [],
    site_ids: [],
    sites: [],
    password_location: null,
    notes: null,
    is_active: true,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
    ...overrides,
  }
}

const accounts: AccountRow[] = [
  makeAccount({ id: 1, name: '工作号', identifier: 'work@example.com', site_ids: [5, 7] }),
  makeAccount({ id: 2, name: null, identifier: 'personal@example.com', site_ids: [] }),
  makeAccount({
    id: 3,
    name: '停用号',
    identifier: 'old@example.com',
    site_ids: [5],
    is_active: false,
  }),
  makeAccount({ id: 4, name: '另一个站', identifier: 'other@example.com', site_ids: [8] }),
]

const maxIds = Array.from({ length: SITE_ACCOUNTS_MAX_ITEMS }, (_, index) => index + 1)

describe('initialSiteAccountIds', () => {
  it('takes the ids of accounts whose site_ids include the edited site', () => {
    expect(initialSiteAccountIds(accounts, 5)).toEqual([1, 3])
  })

  it('starts empty when creating or before the account table has loaded', () => {
    expect(initialSiteAccountIds(accounts, null)).toEqual([])
    expect(initialSiteAccountIds(accounts, undefined)).toEqual([])
    expect(initialSiteAccountIds(undefined, 5)).toEqual([])
  })

  it('starts empty for a site that no account is attached to', () => {
    expect(initialSiteAccountIds(accounts, 99)).toEqual([])
  })
})

describe('siteAccountChips', () => {
  it('uses the readable account name, marks inactive accounts and keeps missing ids removable', () => {
    expect(siteAccountChips([1, 2, 3, 42], accounts)).toEqual([
      { id: 1, label: '工作号', inactive: false },
      { id: 2, label: 'personal@example.com', inactive: false },
      { id: 3, label: '停用号', inactive: true },
      { id: 42, label: '账号 #42', inactive: false },
    ])
  })

  it('keeps the selected order', () => {
    expect(siteAccountChips([3, 1], accounts).map((chip) => chip.id)).toEqual([3, 1])
  })
})

describe('addableSiteAccounts', () => {
  it('lists only unselected active accounts in table order', () => {
    expect(addableSiteAccounts(accounts, [1])).toEqual([
      { id: 2, label: 'personal@example.com' },
      { id: 4, label: '另一个站' },
    ])
  })

  it('has no candidates once every active account is selected', () => {
    expect(addableSiteAccounts(accounts, [1, 2, 4])).toEqual([])
  })
})

describe('account query readiness', () => {
  const fresh = {
    data: { rows: [] },
    isSuccess: true,
    isError: false,
    isFetching: false,
    isStale: false,
  }

  it('treats fresh cached data as ready and fresh', () => {
    expect(siteAccountsQueryStatus(fresh)).toBe('ready')
    expect(isSiteAccountsQueryFresh(fresh)).toBe(true)
  })

  it('treats a stale cache that is refetching as loading and not fresh', () => {
    const refetching = { ...fresh, isFetching: true, isStale: true }
    expect(siteAccountsQueryStatus(refetching)).toBe('loading')
    expect(isSiteAccountsQueryFresh(refetching)).toBe(false)
  })

  it('never treats stale cached data as fresh for establishing the editing baseline', () => {
    const staleIdle = { ...fresh, isFetching: false, isStale: true }
    expect(isSiteAccountsQueryFresh(staleIdle)).toBe(false)
  })

  it('reports error with previous data and while retrying after a failure', () => {
    const failed = {
      ...fresh,
      isSuccess: false,
      isError: true,
      isStale: true,
    }
    expect(siteAccountsQueryStatus(failed)).toBe('error')
    expect(isSiteAccountsQueryFresh(failed)).toBe(false)
    expect(siteAccountsQueryStatus({ ...failed, isFetching: true })).toBe('error')
    expect(isSiteAccountsQueryFresh({ ...failed, isFetching: true })).toBe(false)
  })

  it('reports loading before any data arrives', () => {
    const pending = {
      data: undefined,
      isSuccess: false,
      isError: false,
      isFetching: true,
      isStale: false,
    }
    expect(siteAccountsQueryStatus(pending)).toBe('loading')
    expect(isSiteAccountsQueryFresh(pending)).toBe(false)
  })
})

describe('account roster action guards', () => {
  it('allows actions on a new site regardless of the account query state', () => {
    expect(
      canManageSiteAccounts({
        editing: false,
        accountsStatus: 'loading',
        rosterEstablished: false,
      }),
    ).toBe(true)
    expect(
      canManageSiteAccounts({
        editing: false,
        accountsStatus: 'error',
        rosterEstablished: false,
      }),
    ).toBe(true)
  })

  it('requires both a ready query and an established baseline while editing', () => {
    expect(
      canManageSiteAccounts({
        editing: true,
        accountsStatus: 'ready',
        rosterEstablished: true,
      }),
    ).toBe(true)
    expect(
      canManageSiteAccounts({
        editing: true,
        accountsStatus: 'ready',
        rosterEstablished: false,
      }),
    ).toBe(false)
    expect(
      canManageSiteAccounts({
        editing: true,
        accountsStatus: 'loading',
        rosterEstablished: true,
      }),
    ).toBe(false)
    expect(
      canManageSiteAccounts({
        editing: true,
        accountsStatus: 'error',
        rosterEstablished: true,
      }),
    ).toBe(false)
  })

  it('allows adding only below the maximum item count', () => {
    expect(canAddSiteAccount(maxIds.slice(0, SITE_ACCOUNTS_MAX_ITEMS - 1))).toBe(true)
    expect(canAddSiteAccount(maxIds)).toBe(false)
    expect(canAddSiteAccount([...maxIds, SITE_ACCOUNTS_MAX_ITEMS + 1])).toBe(false)
  })
})

describe('roster set changes and removals', () => {
  it('treats rosters with the same members as unchanged regardless of order', () => {
    expect(sameSiteAccountSet([1, 3], [3, 1])).toBe(true)
    expect(siteAccountRosterChanged([1, 3], [3, 1])).toBe(false)
    expect(siteAccountRosterChanged([1], [1, 3])).toBe(true)
    expect(sameSiteAccountSet([1, 3], [1, 2])).toBe(false)
  })
})

describe('withCreatedSiteAccount', () => {
  it('adds a created account linked to the edited site to both draft and baseline', () => {
    expect(
      withCreatedSiteAccount(
        { accountIds: [1], baselineAccountIds: [1], editingSiteId: 5 },
        makeAccount({ id: 9, site_ids: [5, 7] }),
      ),
    ).toEqual({
      accountIds: [1, 9],
      baselineAccountIds: [1, 9],
    })
  })

  it('adds neither the draft nor the baseline when the created account is not linked to the edited site', () => {
    const state = { accountIds: [2], baselineAccountIds: [1], editingSiteId: 5 }
    expect(withCreatedSiteAccount(state, makeAccount({ id: 9, site_ids: [7] }))).toEqual({
      accountIds: [2],
      baselineAccountIds: [1],
    })
    expect(withCreatedSiteAccount(state, makeAccount({ id: 9, site_ids: [] }))).toEqual({
      accountIds: [2],
      baselineAccountIds: [1],
    })
  })

  it('adds a created account only to the draft when creating an outer site', () => {
    expect(
      withCreatedSiteAccount(
        { accountIds: [1], baselineAccountIds: [], editingSiteId: null },
        makeAccount({ id: 9, site_ids: [5] }),
      ),
    ).toEqual({
      accountIds: [1, 9],
      baselineAccountIds: [],
    })
  })

  it('keeps existing draft choices when adding a created account', () => {
    expect(
      withCreatedSiteAccount(
        { accountIds: [2, 1], baselineAccountIds: [1], editingSiteId: 5 },
        makeAccount({ id: 9, site_ids: [5] }),
      ),
    ).toEqual({
      accountIds: [2, 1, 9],
      baselineAccountIds: [1, 9],
    })
  })

  it('does not duplicate an account that is already in the roster', () => {
    expect(
      withCreatedSiteAccount(
        { accountIds: [1], baselineAccountIds: [1], editingSiteId: 5 },
        makeAccount({ id: 1, site_ids: [5] }),
      ),
    ).toEqual({
      accountIds: [1],
      baselineAccountIds: [1],
    })
  })

  it('lets an account newly linked while editing be removed again', () => {
    const state = { accountIds: [1], baselineAccountIds: [1], editingSiteId: 5 }
    const afterCreate = withCreatedSiteAccount(state, makeAccount({ id: 9, site_ids: [5] }))
    expect(siteAccountRosterChanged(afterCreate.accountIds, afterCreate.baselineAccountIds)).toBe(
      false,
    )
    const afterRemove = {
      accountIds: afterCreate.accountIds.filter((id) => id !== 9),
      baselineAccountIds: afterCreate.baselineAccountIds,
    }
    expect(siteAccountRosterChanged(afterRemove.accountIds, afterRemove.baselineAccountIds)).toBe(
      true,
    )
  })

  it('does not grow a new site draft past the cap when creating a nested account', () => {
    const atCap = withCreatedSiteAccount(
      {
        accountIds: maxIds,
        baselineAccountIds: [],
        editingSiteId: null,
      },
      makeAccount({ id: SITE_ACCOUNTS_MAX_ITEMS + 10, site_ids: [] }),
    )
    expect(atCap.accountIds).toHaveLength(SITE_ACCOUNTS_MAX_ITEMS)
    expect(atCap.accountIds).not.toContain(SITE_ACCOUNTS_MAX_ITEMS + 10)

    const belowCap = withCreatedSiteAccount(
      {
        accountIds: maxIds.slice(0, SITE_ACCOUNTS_MAX_ITEMS - 1),
        baselineAccountIds: [],
        editingSiteId: null,
      },
      makeAccount({ id: SITE_ACCOUNTS_MAX_ITEMS + 10, site_ids: [] }),
    )
    expect(belowCap.accountIds).toHaveLength(SITE_ACCOUNTS_MAX_ITEMS)
    expect(belowCap.accountIds).toContain(SITE_ACCOUNTS_MAX_ITEMS + 10)
  })

  it('still reflects a created account the server linked to the edited site even at the cap', () => {
    const createdId = SITE_ACCOUNTS_MAX_ITEMS + 10
    expect(
      withCreatedSiteAccount(
        {
          accountIds: maxIds,
          baselineAccountIds: maxIds,
          editingSiteId: 5,
        },
        makeAccount({ id: createdId, site_ids: [5] }),
      ),
    ).toEqual({
      accountIds: [...maxIds, createdId],
      baselineAccountIds: [...maxIds, createdId],
    })
  })
})

describe('planSiteSave', () => {
  const base = {
    editing: true,
    fieldsChanged: true,
    accountIds: [1],
    baselineAccountIds: [1],
    rosterEstablished: true,
    accountsStatus: 'ready' as const,
  }

  it('saves only site fields when the roster is untouched even if the account query failed or is loading', () => {
    for (const accountsStatus of ['loading', 'error'] as const) {
      for (const rosterEstablished of [true, false]) {
        expect(planSiteSave({ ...base, accountsStatus, rosterEstablished })).toEqual({
          kind: 'ready',
          writeFields: true,
          putAccountIds: null,
        })
      }
    }
  })

  it('blocks every write when the roster changed but the account table is not ready or failed', () => {
    const states = [
      { accountsStatus: 'loading' as const, rosterEstablished: true },
      { accountsStatus: 'loading' as const, rosterEstablished: false },
      { accountsStatus: 'error' as const, rosterEstablished: true },
      { accountsStatus: 'error' as const, rosterEstablished: false },
    ]
    for (const state of states) {
      for (const fieldsChanged of [true, false]) {
        const plan = planSiteSave({
          ...base,
          ...state,
          fieldsChanged,
          accountIds: [1, 2],
          baselineAccountIds: [1],
        })
        expect(plan.kind).toBe('blocked')
        if (plan.kind === 'blocked') {
          expect(plan.reason).toBe('roster_not_ready')
          expect(plan.message).toContain('重试')
        }
      }
    }
  })

  it('allows the changed roster save after retrying and becoming ready', () => {
    const failed = planSiteSave({
      ...base,
      accountsStatus: 'error',
      accountIds: [1, 2],
      baselineAccountIds: [1],
    })
    expect(failed.kind).toBe('blocked')
    expect(
      planSiteSave({
        ...base,
        accountIds: [1, 2],
        baselineAccountIds: [1],
      }),
    ).toEqual({
      kind: 'ready',
      writeFields: true,
      putAccountIds: [1, 2],
    })
  })

  it('puts only a changed roster when site fields are unchanged', () => {
    expect(
      planSiteSave({
        ...base,
        fieldsChanged: false,
        accountIds: [1, 2],
        baselineAccountIds: [1],
      }),
    ).toEqual({
      kind: 'ready',
      writeFields: false,
      putAccountIds: [1, 2],
    })
  })

  it('closes without writes when neither fields nor roster changed', () => {
    expect(
      planSiteSave({
        ...base,
        fieldsChanged: false,
      }),
    ).toEqual({
      kind: 'ready',
      writeFields: false,
      putAccountIds: null,
    })
  })

  it('puts the roster when creating a site with accounts and skips it when empty', () => {
    const created = {
      ...base,
      editing: false,
      baselineAccountIds: [],
    }
    expect(planSiteSave({ ...created, accountIds: [2, 1] })).toEqual({
      kind: 'ready',
      writeFields: true,
      putAccountIds: [2, 1],
    })
    expect(planSiteSave({ ...created, accountIds: [] })).toEqual({
      kind: 'ready',
      writeFields: true,
      putAccountIds: null,
    })
  })

  it('blocks creating a site whose selected roster is above the cap before any write', () => {
    const tooMany = [...maxIds, SITE_ACCOUNTS_MAX_ITEMS + 1]
    const plan = planSiteSave({
      ...base,
      editing: false,
      baselineAccountIds: [],
      accountIds: tooMany,
    })
    expect(plan.kind).toBe('blocked')
    if (plan.kind === 'blocked') {
      expect(plan.reason).toBe('roster_too_large')
      expect(plan.message).toContain(String(SITE_ACCOUNTS_MAX_ITEMS))
    }
  })

  it('allows creating at the cap and blocks an edited changed roster above the cap', () => {
    const createdAtCap = planSiteSave({
      ...base,
      editing: false,
      baselineAccountIds: [],
      accountIds: maxIds,
    })
    expect(createdAtCap).toEqual({
      kind: 'ready',
      writeFields: true,
      putAccountIds: maxIds,
    })

    const above = [...maxIds, SITE_ACCOUNTS_MAX_ITEMS + 1]
    const editedAbove = planSiteSave({
      ...base,
      accountIds: above,
      baselineAccountIds: maxIds,
    })
    expect(editedAbove.kind).toBe('blocked')
    if (editedAbove.kind === 'blocked') {
      expect(editedAbove.reason).toBe('roster_too_large')
      expect(editedAbove.message).toContain(String(SITE_ACCOUNTS_MAX_ITEMS))
    }
  })

  it('still saves site fields only for an unchanged oversized roster', () => {
    const above = [...maxIds, SITE_ACCOUNTS_MAX_ITEMS + 1]
    expect(
      planSiteSave({
        ...base,
        accountIds: above,
        baselineAccountIds: above,
        accountsStatus: 'error',
      }),
    ).toEqual({
      kind: 'ready',
      writeFields: true,
      putAccountIds: null,
    })
  })
})

describe('planSiteSubmit', () => {
  const values = {
    name: 'V2EX',
    url: 'https://v2ex.com',
    category: '论坛',
    iconUrl: '',
    notes: '',
  }
  const site = {
    id: 5,
    name: 'V2EX',
    url: 'https://v2ex.com',
    category: '论坛',
    icon_url: null,
    notes: null,
    is_active: true,
  }

  it('freezes a create without a roster as a direct submit', () => {
    const plan = planSiteSubmit({
      editing: false,
      site: null,
      values,
      fieldsChanged: true,
      accountIds: [],
      baselineAccountIds: [],
      rosterEstablished: true,
      accountsStatus: 'ready',
    })
    expect(plan).toEqual({
      kind: 'direct',
      submit: { values, site: null, writeFields: true, putAccountIds: null },
    })
  })

  it('routes a create with a roster through the impact check with an empty baseline', () => {
    const plan = planSiteSubmit({
      editing: false,
      site: null,
      values,
      fieldsChanged: true,
      accountIds: [2, 1],
      baselineAccountIds: [],
      rosterEstablished: true,
      accountsStatus: 'ready',
    })
    expect(plan).toEqual({
      kind: 'check',
      request: {
        submit: { values, site: null, writeFields: true, putAccountIds: [2, 1] },
        check: { editingSiteId: null, baselineAccountIds: [], draftAccountIds: [2, 1] },
      },
    })
  })

  it('routes an edited roster change through the check with the opened baseline and site id', () => {
    const plan = planSiteSubmit({
      editing: true,
      site,
      values,
      fieldsChanged: false,
      accountIds: [1, 3],
      baselineAccountIds: [1, 2],
      rosterEstablished: true,
      accountsStatus: 'ready',
    })
    expect(plan).toEqual({
      kind: 'check',
      request: {
        submit: { values, site, writeFields: false, putAccountIds: [1, 3] },
        check: { editingSiteId: 5, baselineAccountIds: [1, 2], draftAccountIds: [1, 3] },
      },
    })
  })

  it('saves edited fields directly when the roster is unchanged', () => {
    const plan = planSiteSubmit({
      editing: true,
      site,
      values,
      fieldsChanged: true,
      accountIds: [2, 1],
      baselineAccountIds: [1, 2],
      rosterEstablished: true,
      accountsStatus: 'ready',
    })
    expect(plan).toEqual({
      kind: 'direct',
      submit: { values, site, writeFields: true, putAccountIds: null },
    })
  })

  it('propagates blocked plans without building a request payload', () => {
    const plan = planSiteSubmit({
      editing: true,
      site,
      values,
      fieldsChanged: true,
      accountIds: [1],
      baselineAccountIds: [1, 2],
      rosterEstablished: false,
      accountsStatus: 'error',
    })
    expect(plan.kind).toBe('blocked')
    if (plan.kind !== 'blocked') return
    expect(plan.reason).toBe('roster_not_ready')
  })
})
