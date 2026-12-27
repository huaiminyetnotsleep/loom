import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  NotificationChannelDto,
  NotificationChannelType,
  NotificationChannelTestResultDto,
} from '@loom/contracts/notifications'
import { notificationChannelsQueryKey } from '@/api'
import { ApiError } from '@/api/client'
import { NotificationChannelFormDialog } from '../NotificationChannelFormDialog'
import { makeChannel } from './fixtures'

interface MutationOptions {
  mutationFn?: (variables: unknown) => Promise<unknown>
  onSuccess?: (result: unknown, variables: unknown) => void
  onError?: (error: unknown) => void
  onSettled?: () => void
}

const mocks = vi.hoisted(() => ({
  invalidate: vi.fn().mockResolvedValue(undefined),
  create: vi.fn(),
  update: vi.fn(),
  testDraft: vi.fn(),
  testSaved: vi.fn(),
  mutateSave: vi.fn(),
  mutateTest: vi.fn(),
  savePending: false,
  testPending: false,
  mutationIndex: 0,
  saveMutation: {} as MutationOptions,
  testMutation: {} as MutationOptions,
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  dialogProps: {} as Record<string, unknown>,
  contentProps: {} as Record<string, unknown>,
  formProps: undefined as Record<string, unknown> | undefined,
  fields: new Map<string, Record<string, unknown>>(),
  buttons: new Map<string, Record<string, unknown>>(),
  labeledButtons: new Map<string, Record<string, unknown>>(),
  selectValue: undefined as string | undefined,
  selectOnValueChange: undefined as ((value: string) => void) | undefined,
  // 静态渲染没有客户端状态：按钩子调用顺序保存 useState 的值。
  hookIndex: 0,
  states: new Map<number, unknown>(),
}))

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
    useState: (initial: unknown) => {
      const index = mocks.hookIndex++
      if (!mocks.states.has(index)) {
        mocks.states.set(
          index,
          typeof initial === 'function' ? (initial as () => unknown)() : initial,
        )
      }
      const value = mocks.states.get(index)
      const setValue = (next: unknown) => {
        const previous = mocks.states.get(index)
        mocks.states.set(
          index,
          typeof next === 'function' ? (next as (prev: unknown) => unknown)(previous) : next,
        )
      }
      return [value, setValue]
    },
  }
})

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: mocks.invalidate }),
  useMutation: (options: MutationOptions) => {
    const index = mocks.mutationIndex++
    if (index === 0) {
      mocks.saveMutation = options
      return { isPending: mocks.savePending, mutate: mocks.mutateSave }
    }
    mocks.testMutation = options
    return { isPending: mocks.testPending, mutate: mocks.mutateTest }
  },
}))

vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  createNotificationChannel: mocks.create,
  updateNotificationChannel: mocks.update,
  testNotificationChannelDraft: mocks.testDraft,
  testNotificationChannel: mocks.testSaved,
}))

vi.mock('sonner', () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError },
}))

// 静态渲染拿不到表单事件：从 JSX 运行时捕获 <form>、输入框与文字按钮的 props。
vi.mock('react/jsx-runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react/jsx-runtime')>()
  const capture = (type: unknown, props: unknown) => {
    if (typeof props !== 'object' || props === null) return
    const record = props as Record<string, unknown>
    if (type === 'form') mocks.formProps = record
    if (
      typeof record.id === 'string' &&
      record.id.startsWith('channel-form-') &&
      typeof record.onChange === 'function'
    ) {
      mocks.fields.set(record.id, record)
    }
    if (typeof record.onClick === 'function' && typeof record.children === 'string') {
      mocks.buttons.set(record.children, record)
    }
    if (typeof record.onClick === 'function' && typeof record['aria-label'] === 'string') {
      mocks.labeledButtons.set(record['aria-label'], record)
    }
  }
  return {
    ...actual,
    jsx: (...args: Parameters<typeof actual.jsx>) => {
      capture(args[0], args[1])
      return actual.jsx(...args)
    },
    jsxs: (...args: Parameters<typeof actual.jsxs>) => {
      capture(args[0], args[1])
      return actual.jsxs(...args)
    },
  }
})
vi.mock('react/jsx-dev-runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react/jsx-dev-runtime')>()
  return {
    ...actual,
    jsxDEV: (...args: Parameters<typeof actual.jsxDEV>) => {
      if (typeof args[1] === 'object' && args[1] !== null) {
        const record = args[1] as Record<string, unknown>
        if (args[0] === 'form') mocks.formProps = record
        if (
          typeof record.id === 'string' &&
          record.id.startsWith('channel-form-') &&
          typeof record.onChange === 'function'
        ) {
          mocks.fields.set(record.id, record)
        }
        if (typeof record.onClick === 'function' && typeof record.children === 'string') {
          mocks.buttons.set(record.children, record)
        }
        if (typeof record.onClick === 'function' && typeof record['aria-label'] === 'string') {
          mocks.labeledButtons.set(record['aria-label'], record)
        }
      }
      return actual.jsxDEV(...args)
    },
  }
})

vi.mock('@/components/ui/dialog', () => {
  const passthrough =
    (tag: string, record?: Record<string, unknown>) =>
    ({ children, ...rest }: { children?: ReactNode } & Record<string, unknown>) => {
      if (record) Object.assign(record, rest)
      return <div data-stub={tag}>{children}</div>
    }
  return {
    Dialog: passthrough('dialog', mocks.dialogProps),
    DialogContent: passthrough('dialog-content', mocks.contentProps),
    DialogHeader: passthrough('dialog-header'),
    DialogTitle: passthrough('dialog-title'),
    DialogDescription: passthrough('dialog-description'),
  }
})

vi.mock('@/components/ui/select', () => ({
  Select: ({
    value,
    onValueChange,
    children,
  }: {
    value?: string
    onValueChange?: (value: string) => void
    children?: ReactNode
  }) => {
    mocks.selectValue = value
    mocks.selectOnValueChange = onValueChange
    return <div data-stub="select">{children}</div>
  },
  SelectTrigger: ({
    id,
    children,
    'aria-invalid': ariaInvalid,
    'aria-describedby': describedBy,
    'aria-disabled': ariaDisabled,
  }: {
    id?: string
    children?: ReactNode
    'aria-invalid'?: boolean
    'aria-describedby'?: string
    'aria-disabled'?: boolean
  }) => (
    <button
      type="button"
      id={id}
      aria-invalid={ariaInvalid}
      aria-describedby={describedBy}
      aria-disabled={ariaDisabled}
      data-stub="select-trigger"
    >
      {children}
    </button>
  ),
  SelectValue: ({ placeholder }: { placeholder?: string }) => (
    <span data-stub="select-value">{mocks.selectValue ?? placeholder ?? ''}</span>
  ),
  SelectContent: ({ children }: { children?: ReactNode }) => (
    <div data-stub="select-content">{children}</div>
  ),
  SelectItem: ({ value, children }: { value: string; children?: ReactNode }) => (
    <div data-stub="select-item" data-value={value}>
      {children}
    </div>
  ),
}))

const createdChannel = makeChannel({ id: 12, name: '飞书群' })
const telegramChannel = makeChannel({
  id: 7,
  type: 'telegram',
  name: '工作通知',
  hint: '****abcd',
})

/** 每次静态渲染重置钩子与捕获，同一测试内的多次渲染复用已写入的 useState 值。 */
function renderMarkup(element: ReactNode) {
  mocks.hookIndex = 0
  mocks.mutationIndex = 0
  mocks.formProps = undefined
  mocks.fields.clear()
  mocks.buttons.clear()
  mocks.labeledButtons.clear()
  return renderToStaticMarkup(element)
}

const renderDialog = (props: Partial<Parameters<typeof NotificationChannelFormDialog>[0]> = {}) =>
  renderMarkup(<NotificationChannelFormDialog open onOpenChange={vi.fn()} {...props} />)

function submitForm() {
  const event = { preventDefault: vi.fn() }
  const form = mocks.formProps as
    { onSubmit: (submitEvent: { preventDefault: () => void }) => void } | undefined
  expect(form).toBeDefined()
  form?.onSubmit(event)
  return event
}

function clickButton(label: string) {
  const props = mocks.buttons.get(label)
  const onClick = props?.onClick
  if (typeof onClick !== 'function') throw new Error(`missing button ${label}`)
  onClick()
}

function clickLabeledButton(label: string) {
  const props = mocks.labeledButtons.get(label)
  const onClick = props?.onClick
  if (typeof onClick !== 'function') throw new Error(`missing button ${label}`)
  onClick()
}

function changeField(id: string, value: string) {
  const props = mocks.fields.get(id)
  const onChange = props?.onChange
  if (typeof onChange !== 'function') throw new Error(`missing field ${id}`)
  onChange({ target: { value } })
}

function chooseType(type: NotificationChannelType) {
  renderDialog()
  const handler = mocks.selectOnValueChange
  if (!handler) throw new Error('missing select handler')
  handler(type)
  return renderDialog()
}

function buttonTag(markup: string, label: string): string {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return (
    markup.match(
      new RegExp(`<button[^>]*>(?:(?!</button>).)*${escaped}(?:(?!</button>).)*</button>`),
    )?.[0] ?? ''
  )
}

beforeEach(() => {
  mocks.invalidate.mockClear()
  mocks.create.mockReset()
  mocks.update.mockReset()
  mocks.testDraft.mockReset()
  mocks.testSaved.mockReset()
  mocks.mutateSave.mockClear()
  mocks.mutateTest.mockClear()
  mocks.savePending = false
  mocks.testPending = false
  mocks.mutationIndex = 0
  mocks.saveMutation = {}
  mocks.testMutation = {}
  mocks.toastSuccess.mockClear()
  mocks.toastError.mockClear()
  for (const record of [mocks.dialogProps, mocks.contentProps]) {
    for (const key of Object.keys(record)) delete record[key]
  }
  mocks.formProps = undefined
  mocks.fields.clear()
  mocks.buttons.clear()
  mocks.labeledButtons.clear()
  mocks.selectValue = undefined
  mocks.selectOnValueChange = undefined
  mocks.hookIndex = 0
  mocks.states.clear()
})

describe('NotificationChannelFormDialog create rendering', () => {
  it('renders the create title, type picker with all five options and no config fields yet', () => {
    const markup = renderDialog()

    expect(markup).toContain('新建渠道')
    expect(markup).toContain('渠道类型')
    expect(markup).toContain('选择渠道类型')
    expect(markup).toContain('先选择渠道类型，再填写对应配置。')
    for (const label of ['Webhook', 'Telegram', 'Discord', '飞书', '钉钉']) {
      expect(markup).toContain(label)
    }
    expect(markup).toContain('名称')
    expect(markup).not.toContain('channel-form-url')
    expect(markup).not.toContain('Bot Token')
    expect(markup).not.toContain('怎么获取')
    expect(markup).toContain('取消')
    expect(markup).toContain('发送测试')
    expect(markup).toContain('保存')
    expect(markup).not.toContain('编辑渠道')
  })

  it('asks for a channel type before submitting and does not send a request', () => {
    renderDialog()
    submitForm()

    const markup = renderDialog()
    expect(markup).toContain('请选择渠道类型')
    expect(markup).toContain('id="channel-form-type-error"')
    expect(markup).toContain('aria-invalid="true"')
    expect(mocks.mutateSave).not.toHaveBeenCalled()
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('shows webhook fields and password-masked secret without setup guides', () => {
    const markup = chooseType('webhook')

    expect(markup).toContain('接收地址')
    expect(markup).toContain('https://example.com/webhook')
    expect(markup).toContain('签名密钥（选填）')
    expect(markup).toContain('type="password"')
    expect(markup).toContain('aria-label="显示签名密钥（选填）"')
    expect(markup).not.toContain('怎么获取')
    expect(markup).not.toContain('Bot Token')
  })

  it('shows telegram fields with the BotFather and getUpdates guide', () => {
    const markup = chooseType('telegram')

    expect(markup).toContain('Bot Token')
    expect(markup).toContain('Chat ID')
    expect(markup).toContain('type="password"')
    expect(markup).toContain('aria-label="显示Bot Token"')
    expect(markup).toContain('怎么获取')
    expect(markup).toContain('@BotFather')
    expect(markup).toContain('/newbot')
    expect(markup).toContain('https://api.telegram.org/bot&lt;你的 token&gt;/getUpdates')
    expect(markup).toContain('result[].message.chat.id')
    // 群与频道的 Chat ID 是负数：不用数字键盘，保留可输入负号的默认键盘。
    expect(markup).not.toContain('inputmode="numeric"')
  })

  it('renders all credential fields empty on a fresh mount', () => {
    const markup = chooseType('telegram')

    expect(markup).toMatch(/<input[^>]*id="channel-form-botToken"[^>]*value=""/)
    expect(markup).toMatch(/<input[^>]*id="channel-form-chatId"[^>]*value=""/)
  })

  it('shows discord fields with the webhook guide and no secret field', () => {
    const markup = chooseType('discord')

    expect(markup).toContain('Webhook 地址')
    expect(markup).toContain('https://discord.com/api/webhooks/...')
    expect(markup).toContain('整合')
    expect(markup).not.toContain('签名密钥')
    expect(markup).not.toContain('type="password"')
  })

  it('shows feishu fields with the keyword warning and recommended signature option', () => {
    const markup = chooseType('feishu')

    expect(markup).toContain('Webhook 地址')
    expect(markup).toContain('签名密钥（选填）')
    expect(markup).toContain('type="password"')
    expect(markup).toContain('自定义关键词')
    expect(markup).toContain('签名校验')
  })

  it('shows dingtalk fields with the signature-only recommendation', () => {
    const markup = chooseType('dingtalk')

    expect(markup).toContain('Webhook 地址')
    expect(markup).toContain('加签密钥（选填）')
    expect(markup).toContain('type="password"')
    expect(markup).toContain('加签')
    expect(markup).toContain('不要选「自定义关键词」')
  })

  it('clears config fields when switching to another type', () => {
    chooseType('webhook')
    const handler = mocks.selectOnValueChange
    handler?.('discord')
    const markup = renderDialog()

    expect(markup).toContain('https://discord.com/api/webhooks/...')
    expect(markup).not.toContain('接收地址')
    expect(markup).not.toContain('签名密钥')
  })
})

describe('NotificationChannelFormDialog edit rendering', () => {
  it('renders the edit title, fixed type, masked hint and collapsed replace-config control', () => {
    const markup = renderDialog({ channel: telegramChannel })

    expect(markup).toContain('编辑渠道')
    expect(markup).toContain('Telegram')
    expect(markup).toContain('类型创建后不可更改')
    // 编辑模式类型只读，不再用 htmlFor 关联到非表单控件。
    expect(markup).not.toContain('for="channel-form-type"')
    expect(markup).toContain('value="工作通知"')
    expect(markup).toContain('当前凭据：')
    expect(markup).toContain('****abcd')
    expect(markup).toContain('凭据不会回显，需要更换时点「更换配置」。')
    expect(markup).toContain('aria-expanded="false"')
    expect(markup).toContain('更换配置')
    expect(markup).not.toContain('id="channel-form-botToken"')
    expect(markup).not.toContain('选择渠道类型')
  })

  it('resets revealed fields and form message when collapsing and reopening replace-config', () => {
    renderDialog({ channel: telegramChannel })
    clickButton('更换配置')
    renderDialog({ channel: telegramChannel })
    changeField('channel-form-botToken', '1:token')
    renderDialog({ channel: telegramChannel })
    clickLabeledButton('显示Bot Token')
    expect(renderDialog({ channel: telegramChannel })).toContain('aria-label="隐藏Bot Token"')

    clickButton('取消更换配置')
    renderDialog({ channel: telegramChannel })
    clickButton('更换配置')
    const reopened = renderDialog({ channel: telegramChannel })
    expect(reopened).toContain('aria-label="显示Bot Token"')
    expect(reopened).not.toContain('aria-label="隐藏Bot Token"')
  })

  it('expands the full config fields after clicking replace-config and supports collapsing', () => {
    renderDialog({ channel: telegramChannel })
    clickButton('更换配置')
    const expanded = renderDialog({ channel: telegramChannel })

    expect(expanded).toContain('aria-expanded="true"')
    expect(expanded).toContain('取消更换配置')
    expect(expanded).toContain('保存后会整体替换为下面的新配置。')
    expect(expanded).toContain('id="channel-form-botToken"')
    expect(expanded).toContain('id="channel-form-chatId"')
    expect(expanded).toContain('Bot Token')

    clickButton('取消更换配置')
    const collapsed = renderDialog({ channel: telegramChannel })
    expect(collapsed).toContain('aria-expanded="false"')
    expect(collapsed).toContain('更换配置')
    expect(collapsed).not.toContain('id="channel-form-botToken"')
  })
})

describe('NotificationChannelFormDialog validation', () => {
  it('shows field errors in order when required config values are missing', () => {
    chooseType('telegram')
    submitForm()

    const markup = renderDialog()
    expect(markup).toContain('请输入 Bot Token')
    expect(markup).toContain('请输入 Chat ID')
    expect(markup).toContain('id="channel-form-botToken-error"')
    expect(markup).toContain('id="channel-form-chatId-error"')
    expect(markup).toContain('aria-describedby="channel-form-botToken-error"')
    expect(mocks.mutateSave).not.toHaveBeenCalled()
  })

  it('shows an invalid whsec_ secret error under the secret field', () => {
    chooseType('webhook')
    changeField('channel-form-name', '通知')
    changeField('channel-form-url', 'https://example.com/hook')
    changeField('channel-form-secret', 'whsec_not!base64')
    renderDialog()
    submitForm()

    const markup = renderDialog()
    expect(markup).toContain('id="channel-form-secret-error"')
    expect(markup).toContain('aria-describedby="channel-form-secret-error"')
    expect(markup).toContain('以 whsec_ 开头的签名密钥，后面必须是 Base64 编码的内容')
    expect(mocks.mutateSave).not.toHaveBeenCalled()
  })

  it('shows the name error when the name is blank', () => {
    chooseType('webhook')
    submitForm()

    const markup = renderDialog()
    expect(markup).toContain('请输入渠道名称')
    expect(markup).toContain('id="channel-form-name-error"')
    expect(mocks.mutateSave).not.toHaveBeenCalled()
  })

  it('clears a field error when the user edits that field', () => {
    chooseType('webhook')
    submitForm()
    expect(renderDialog()).toContain('请输入渠道名称')

    changeField('channel-form-name', '通知')
    renderDialog()
    const markup = renderDialog()
    expect(markup).not.toContain('请输入渠道名称')
    // 配置字段的错误仍然保留，直到对应字段被编辑。
    expect(markup).toContain('请输入接收地址')
  })

  it('clears the form-level error when a field changes or the form is resubmitted', () => {
    chooseType('webhook')
    renderDialog()
    mocks.saveMutation.onError?.(new ApiError(500, 'internal_error'))
    expect(renderDialog()).toContain('保存失败（internal_error）')

    changeField('channel-form-name', '通知')
    expect(renderDialog()).not.toContain('保存失败（internal_error）')

    mocks.saveMutation.onError?.(new ApiError(500, 'internal_error'))
    expect(renderDialog()).toContain('保存失败（internal_error）')
    submitForm()
    expect(renderDialog()).not.toContain('保存失败（internal_error）')
    expect(renderDialog()).toContain('请输入接收地址')
  })

  it('clears the form-level error when toggling replace-config', () => {
    renderDialog({ channel: telegramChannel })
    mocks.saveMutation.onError?.(new ApiError(500, 'internal_error'))
    expect(renderDialog({ channel: telegramChannel })).toContain('保存失败（internal_error）')

    clickButton('更换配置')
    expect(renderDialog({ channel: telegramChannel })).not.toContain('保存失败（internal_error）')
  })

  it('maps invalid_request details onto fields and omits the generic message', () => {
    chooseType('webhook')
    renderDialog()
    mocks.saveMutation.onError?.(
      new ApiError(400, 'invalid_request', [
        { path: 'name', message: '渠道名称已存在' },
        { path: 'config.url', message: '接收地址不可用' },
      ]),
    )
    const markup = renderDialog()

    expect(markup).toContain('id="channel-form-name-error"')
    expect(markup).toContain('渠道名称已存在')
    expect(markup).toContain('id="channel-form-url-error"')
    expect(markup).toContain('接收地址不可用')
    expect(markup).not.toContain('请求内容无效，请检查填写内容')
  })

  it('falls back to the general message when invalid_request details have no matching path', () => {
    chooseType('webhook')
    renderDialog()
    mocks.saveMutation.onError?.(
      new ApiError(400, 'invalid_request', [{ path: 'config.unknown', message: '未知字段错误' }]),
    )
    const markup = renderDialog()

    expect(markup).not.toContain('未知字段错误')
    expect(markup).toContain('请求内容无效，请检查填写内容')
  })
})

describe('NotificationChannelFormDialog saving', () => {
  it('creates a channel with the selected type, trimmed name, enabled true and config', () => {
    chooseType('telegram')
    changeField('channel-form-name', ' 工作通知 ')
    changeField('channel-form-botToken', ' 123456:ABC-def ')
    changeField('channel-form-chatId', ' -100123 ')
    renderDialog()
    submitForm()

    expect(mocks.mutateSave).toHaveBeenCalledWith({
      kind: 'create',
      input: {
        type: 'telegram',
        name: '工作通知',
        enabled: true,
        config: { botToken: '123456:ABC-def', chatId: '-100123' },
      },
    })
  })

  it('omits an empty optional secret when creating', () => {
    chooseType('webhook')
    changeField('channel-form-name', '通知')
    changeField('channel-form-url', 'https://example.com/hook')
    renderDialog()
    submitForm()

    expect(mocks.mutateSave).toHaveBeenCalledWith({
      kind: 'create',
      input: {
        type: 'webhook',
        name: '通知',
        enabled: true,
        config: { url: 'https://example.com/hook' },
      },
    })
  })

  it('ignores a second submit while the first save is still in flight', () => {
    chooseType('webhook')
    changeField('channel-form-name', '通知')
    changeField('channel-form-url', 'https://example.com/hook')
    renderDialog()

    submitForm()
    submitForm()
    expect(mocks.mutateSave).toHaveBeenCalledTimes(1)
  })

  it('calls the create API and invalidates the channel list', async () => {
    mocks.create.mockResolvedValue(createdChannel)
    renderDialog()
    const input = {
      type: 'webhook' as const,
      name: '通知',
      enabled: true,
      config: { url: 'https://example.com/hook' },
    }

    await expect(mocks.saveMutation.mutationFn?.({ kind: 'create', input })).resolves.toEqual(
      createdChannel,
    )
    expect(mocks.create).toHaveBeenCalledWith(input)
    expect(mocks.update).not.toHaveBeenCalled()
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: notificationChannelsQueryKey })
  })

  it('calls the update API with the channel id and patch', async () => {
    mocks.update.mockResolvedValue(telegramChannel)
    renderDialog({ channel: telegramChannel })
    const patch = { name: '新名称', config: { botToken: '1:abc', chatId: '2' } }

    await expect(
      mocks.saveMutation.mutationFn?.({ kind: 'update', id: telegramChannel.id, patch }),
    ).resolves.toEqual(telegramChannel)
    expect(mocks.update).toHaveBeenCalledWith(telegramChannel.id, patch)
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('edits only the name without config when replace-config is collapsed', () => {
    renderDialog({ channel: telegramChannel })
    changeField('channel-form-name', ' 新名称 ')
    renderDialog({ channel: telegramChannel })
    submitForm()

    expect(mocks.mutateSave).toHaveBeenCalledWith({
      kind: 'update',
      id: telegramChannel.id,
      patch: { name: '新名称' },
    })
  })

  it('closes without a request when nothing changed while editing', () => {
    const onOpenChange = vi.fn()
    renderMarkup(
      <NotificationChannelFormDialog open onOpenChange={onOpenChange} channel={telegramChannel} />,
    )
    submitForm()

    expect(mocks.mutateSave).not.toHaveBeenCalled()
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('replaces config wholly when replace-config is expanded and renamed', () => {
    renderDialog({ channel: telegramChannel })
    clickButton('更换配置')
    renderDialog({ channel: telegramChannel })
    changeField('channel-form-name', '新名称')
    changeField('channel-form-botToken', ' 1:token ')
    changeField('channel-form-chatId', ' 999 ')
    renderDialog({ channel: telegramChannel })
    submitForm()

    expect(mocks.mutateSave).toHaveBeenCalledWith({
      kind: 'update',
      id: telegramChannel.id,
      patch: { name: '新名称', config: { botToken: '1:token', chatId: '999' } },
    })
  })

  it('notifies and closes on create success', () => {
    const onOpenChange = vi.fn()
    renderDialog({ onOpenChange })

    mocks.saveMutation.onSuccess?.(
      { ...createdChannel, name: '飞书群' },
      { kind: 'create', input: {} },
    )
    expect(mocks.toastSuccess).toHaveBeenCalledWith('已新建渠道「飞书群」', { duration: 4000 })
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('notifies and closes on update success', () => {
    const onOpenChange = vi.fn()
    renderDialog({ channel: telegramChannel, onOpenChange })

    mocks.saveMutation.onSuccess?.(
      { ...telegramChannel, name: '新名称' },
      { kind: 'update', id: telegramChannel.id, patch: { name: '新名称' } },
    )
    expect(mocks.toastSuccess).toHaveBeenCalledWith('已保存「新名称」的修改', { duration: 4000 })
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('keeps the dialog open with the mapped reason on failure and refreshes on conflict codes', () => {
    const onOpenChange = vi.fn()
    renderDialog({ onOpenChange })

    mocks.saveMutation.onError?.(new ApiError(500, 'internal_error'))
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(mocks.invalidate).not.toHaveBeenCalled()
    expect(renderDialog({ onOpenChange })).toContain('保存失败（internal_error）')

    mocks.saveMutation.onError?.(new ApiError(400, 'channel_limit_reached'))
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: notificationChannelsQueryKey })
    expect(renderDialog({ onOpenChange })).toContain('通知渠道数量已达上限（最多 20 个）')

    mocks.invalidate.mockClear()
    mocks.saveMutation.onError?.(new ApiError(404, 'channel_not_found'))
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: notificationChannelsQueryKey })
    expect(renderDialog({ onOpenChange })).toContain('通知渠道不存在或已被删除')
  })
})

describe('NotificationChannelFormDialog test send', () => {
  it('sends the draft test request after validating the selected type config', () => {
    chooseType('webhook')
    changeField('channel-form-url', ' https://example.com/test ')
    changeField('channel-form-secret', ' s3cret ')
    renderDialog()
    clickButton('发送测试')

    expect(mocks.mutateTest).toHaveBeenCalledWith({
      kind: 'draft',
      input: {
        type: 'webhook',
        config: { url: 'https://example.com/test', secret: 's3cret' },
      },
    })
  })

  it('does not send when draft config is invalid and shows an inline failure', () => {
    chooseType('telegram')
    renderDialog()
    clickButton('发送测试')

    expect(mocks.mutateTest).not.toHaveBeenCalled()
    const markup = renderDialog()
    expect(markup).toContain('请先修正表单里标红的配置项，再发送测试。')
    expect(markup).toContain('请输入 Bot Token')
  })

  it('tests the saved config by id when editing without replacing config', () => {
    renderDialog({ channel: telegramChannel })
    clickButton('发送测试')

    expect(mocks.mutateTest).toHaveBeenCalledWith({ kind: 'saved', id: telegramChannel.id })
  })

  it('tests the draft config when editing with replace-config expanded', () => {
    renderDialog({ channel: telegramChannel })
    clickButton('更换配置')
    renderDialog({ channel: telegramChannel })
    changeField('channel-form-botToken', '1:token')
    changeField('channel-form-chatId', '998')
    renderDialog({ channel: telegramChannel })
    clickButton('发送测试')

    expect(mocks.mutateTest).toHaveBeenCalledWith({
      kind: 'draft',
      input: { type: 'telegram', config: { botToken: '1:token', chatId: '998' } },
    })
  })

  it('ignores a second test click while the first test is in flight', () => {
    renderDialog({ channel: telegramChannel })
    clickButton('发送测试')
    clickButton('发送测试')

    expect(mocks.mutateTest).toHaveBeenCalledTimes(1)
  })

  it('calls the draft or saved test API', async () => {
    const ok: NotificationChannelTestResultDto = { ok: true }
    mocks.testDraft.mockResolvedValue(ok)
    mocks.testSaved.mockResolvedValue(ok)
    renderDialog({ channel: telegramChannel })
    const input = {
      type: 'webhook' as const,
      config: { url: 'https://example.com/test' },
    }

    await expect(mocks.testMutation.mutationFn?.({ kind: 'draft', input })).resolves.toEqual(ok)
    expect(mocks.testDraft).toHaveBeenCalledWith(input)

    await expect(
      mocks.testMutation.mutationFn?.({ kind: 'saved', id: telegramChannel.id }),
    ).resolves.toEqual(ok)
    expect(mocks.testSaved).toHaveBeenCalledWith(telegramChannel.id)
  })

  it('shows inline success and failure results from the test response', () => {
    const channel: NotificationChannelDto = telegramChannel
    renderDialog({ channel })

    mocks.testMutation.onSuccess?.({ ok: true }, { kind: 'saved', id: channel.id })
    expect(renderDialog({ channel })).toContain('测试消息已发送，请到接收端查看。')

    mocks.testMutation.onSuccess?.(
      { ok: false, error: 'rate_limited' },
      { kind: 'saved', id: channel.id },
    )
    const failed = renderDialog({ channel })
    expect(failed).toContain('测试发送失败：发送过于频繁，已被对方限流，请稍后再试')
    expect(failed).toContain('role="alert"')
  })

  it('shows inline request errors and refreshes when the saved channel is gone', () => {
    renderDialog({ channel: telegramChannel })

    mocks.testMutation.onError?.(new ApiError(500, 'internal_error'))
    expect(renderDialog({ channel: telegramChannel })).toContain(
      '测试发送失败：请求失败（internal_error）',
    )

    mocks.testMutation.onError?.(new ApiError(404, 'channel_not_found'))
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: notificationChannelsQueryKey })
    expect(renderDialog({ channel: telegramChannel })).toContain('通知渠道不存在或已被删除')
  })

  it('maps invalid_request details from a failed test onto fields', () => {
    chooseType('webhook')
    renderDialog()
    mocks.testMutation.onError?.(
      new ApiError(400, 'invalid_request', [{ path: 'config.url', message: '测试地址不可用' }]),
    )
    const markup = renderDialog()

    expect(markup).toContain('id="channel-form-url-error"')
    expect(markup).toContain('测试地址不可用')
    expect(markup).not.toContain('测试发送失败')
  })

  it('falls back to the inline test message when test details have no matching path', () => {
    chooseType('webhook')
    renderDialog()
    mocks.testMutation.onError?.(
      new ApiError(400, 'invalid_request', [{ path: 'config.unknown', message: '未知字段错误' }]),
    )
    const markup = renderDialog()

    expect(markup).not.toContain('未知字段错误')
    expect(markup).toContain('测试发送失败：请求内容无效，请检查填写内容')
  })

  it('shows the general message when test details point at config fields hidden in collapsed edit mode', () => {
    const webhookChannel = makeChannel({ id: 11, type: 'webhook', name: '通用通知' })
    renderDialog({ channel: webhookChannel })
    mocks.testMutation.onError?.(
      new ApiError(400, 'invalid_request', [{ path: 'config.url', message: '接收地址不可用' }]),
    )
    const markup = renderDialog({ channel: webhookChannel })

    expect(markup).not.toContain('接收地址不可用')
    expect(markup).not.toContain('id="channel-form-url-error"')
    expect(markup).toContain('测试发送失败：请求内容无效，请检查填写内容')
  })
})

describe('NotificationChannelFormDialog pending state', () => {
  it('locks fields, close and actions with aria-disabled while saving', () => {
    mocks.savePending = true
    const onOpenChange = vi.fn()
    const markup = renderDialog({ onOpenChange, channel: telegramChannel })

    expect(mocks.contentProps.closeDisabled).toBe(true)
    expect(markup).toContain('保存中…')
    expect(markup).toMatch(/readonly=""/i)
    for (const label of ['取消', '发送测试', '保存']) {
      const tag = buttonTag(markup, label)
      expect(tag).toContain('aria-disabled="true"')
      expect(tag).not.toMatch(/\sdisabled=""/)
    }
    const escape = { preventDefault: vi.fn() }
    ;(mocks.contentProps.onEscapeKeyDown as (event: { preventDefault: () => void }) => void)(escape)
    expect(escape.preventDefault).toHaveBeenCalledTimes(1)
    const outside = { preventDefault: vi.fn() }
    ;(mocks.contentProps.onInteractOutside as (event: { preventDefault: () => void }) => void)(
      outside,
    )
    expect(outside.preventDefault).toHaveBeenCalledTimes(1)

    const dialogOpenChange = mocks.dialogProps.onOpenChange as (next: boolean) => void
    dialogOpenChange(false)
    expect(onOpenChange).not.toHaveBeenCalled()
    clickButton('取消')
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('locks actions and shows testing text while a test is in flight', () => {
    mocks.testPending = true
    renderDialog({ channel: telegramChannel })

    const markup = renderDialog({ channel: telegramChannel })
    expect(mocks.contentProps.closeDisabled).toBe(true)
    expect(markup).toContain('测试中…')
    expect(buttonTag(markup, '取消')).toContain('aria-disabled="true"')
    expect(buttonTag(markup, '测试中…')).toContain('aria-disabled="true"')
    expect(buttonTag(markup, '保存')).toContain('aria-disabled="true"')
    expect(markup).toMatch(/readonly=""/i)
  })
})
