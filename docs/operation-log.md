# 操作日志（基础设施、认证采集与只读查询）

本阶段实现操作日志的数据库表、共享写入契约、服务端安全写入口、请求级客户端来源采集、认证事件接入、受保护的只读查询 API 与 30×24 小时过期清理；域名 / 站点 / 账号业务写入点的接入与前端界面由后续任务完成。目前只有认证事件会自动产生日志。

## 存储与安全边界

- 表与索引见[数据库表设计](database-schema.md#operation_log--操作日志)；迁移 `0026`–`0028` 单文件单语句，Worker 迁移清单由生成脚本维护。
- 不建业务外键：域名、站点、账号删除后，日志仍按当时的对象编号与名称快照可读。
- 封闭集合：`module`（auth / domains / sites / accounts）、`action`、`result`（success / failure / partial）、固定 `reason_code`、设备类型 / 浏览器 / 操作系统枚举。未知值一律拒绝。
- 只记录已知变更字段名（`changed_fields`），不记录字段值；不记录请求体、原始异常、密码、令牌、Cookie、登录名、邮箱、密码库位置、备注内容或原始 User-Agent。
- 目标快照：单对象事件用 `object_id` 与 `object_name`（账号只有编号，`object_name` 恒为 null；认证事件没有对象）。批量删除与站点账号名单用 `targets` 数组：域名/站点目标为 `{ type, id, name }`（域名名称须符合规范化域名格式，站点名称为去首尾空格后 1–50 字符），账号目标为 `{ type: 'account', id, change: 'added' | 'removed' }`。`targets` 只要出现就必须是非空数组（`[]` 一律拒绝），因此任何合法写入都能在列表与详情回读。
- 客户端信息全部可空：`client_ip`（可信 IPv4/IPv6）、`device_type`、`browser`、`browser_version`、`os`、`os_version`。版本只接受 1–4 段数字（如 `131.0.6778.86`），无法识别时为 null；没有浏览器/系统类型时不能带对应版本。原始 UA 没有存储列。

## 认证事件（已接入）

认证服务在确认业务结果后，通过同一个安全写入口（`record`）记录封闭字段，并等待写入完成（保证 Worker 请求生命周期内落库；写日志失败不改变认证结果）：

| 触发               | 事件                                                 | 说明                                                                            |
| ------------------ | ---------------------------------------------------- | ------------------------------------------------------------------------------- |
| 首次初始化成功     | `auth` / `setup` / `success`                         | 仅首次成功记录一条，不额外记录登录                                              |
| 登录成功           | `auth` / `login` / `success`                         | 创建新会话后记录                                                                |
| 实际密码校验失败   | `auth` / `login` / `failure` / `invalid_credentials` | 仅密码校验失败；响应体仍只有 `{ error: 'invalid_credentials' }`，不泄露更多信息 |
| 有效会话被退出撤销 | `auth` / `logout` / `success`                        | 仅当对应会话行存在、尚未过期并被删除时记录一次                                  |

以下情况不记录：初始化失败（`already_setup`、`invalid_setup_token`、`setup_token_unconfigured`、`invalid_input`）、登录畸形输入 / 未初始化 / 被限流拦截的 `429 locked_out`、未认证或只读请求（含 `/api/auth/state`、业务资源读取与操作日志读取）、跨站 Origin 拒绝、重复 / 无效 / 已过期令牌的退出，以及查询参数或业务校验失败。认证事件不带对象编号、对象名称、目标快照或变更字段；不记录登录名、密码、令牌、Cookie、请求体或原始异常。会话删除语句改用 `DELETE … RETURNING expires_at`：保持原有删除行为（过期行同样删除），同时精确判断是否确实撤销了有效会话。

## 客户端来源采集（请求级，后续业务模块直接复用）

- 采集器在 `apps/api/src/modules/operation-logs/client.ts`：`createOperationLogClientCollector(clientIdentity)` 在 `createApp` 内创建一次并传给认证路由（域名 / 站点 / 账号路由可复用同一实例）。采集器不保存请求、身份或 UA 状态；每次调用返回一份普通字段快照（`OperationLogClientFields`），由路由传给服务层，不存在跨请求可变全局。
- 路由按需调用 `fromRequest(c)`；登录路由已为限速取得可信来源时用 `fromTrustedAddress(c, identity)` 复用同一结果，避免重复调用平台适配器。平台适配器抛错或返回缺失 / 非法地址只把 `client_ip` 降级为 null，事件仍按其余字段记录；登录限速来源的原有取值与错误行为不变。
- `client_ip` 只来自 `AppOptions.clientIdentity`：Node/Docker 的 `nodeAppOptions`（直连时取连接远端地址；仅在 `LOOM_TRUST_PROXY=1` 时取 `X-Forwarded-For` 最后一项，开关语义与提示不变），Worker 取 Cloudflare 边缘覆盖的 `CF-Connecting-IP`。采集器自身不读取 `X-Forwarded-For`、`X-Real-IP` 等任意转发头；未配置平台适配器时 `client_ip` 恒为 null。地址去除首尾空白后按共享契约的 IPv4/IPv6 校验，非法、超长（>45 字符）或带端口 / 括号 / 多值等一律降级为 null。
- 设备信息来自客户端自报的 `User-Agent`，只输出封闭枚举与版本，不保存原始 UA，不调用外部查询或缓存：
  - 缺失、空白、含控制字符、超过 1024 个字符或无法识别时，设备类型 / 浏览器 / 系统及版本全部为 null（事件仍记录）。
  - `device_type`：爬虫与自动化客户端（如 Googlebot、bingbot、HeadlessChrome）记 `bot` 且不推断浏览器 / 系统；iPad、平板标记或未带 `Mobile` 的 Android 记 `tablet`；iPhone/iPod、带 `Mobile` 的 Android、Windows Phone 等记 `mobile`；Windows NT、Macintosh、X11、Linux、CrOS 记 `desktop`；其余仅能识别浏览器或系统时记 `other`，无法识别时 null。
  - `browser` 按顺序识别 Edge（`Edg/`、`EdgA/`、`EdgiOS/`、旧 `Edge/`）、Opera（`OPR/`、`OPiOS/`、`OPT/`、旧 `Opera/`）、Samsung Internet、已知的其它浏览器 / 应用内 WebView（Vivaldi、YaBrowser、UCBrowser、微信 / Line / Facebook / Instagram 等）→ `other`、Firefox（含 `FxiOS/`）、Chrome（含 `CriOS/`）、Safari（仅 Apple 平台的 `Version/` + `Safari/`）；其余仅带 WebKit / Gecko 标记的记 `other`。先识别派生浏览器，避免把内嵌 Chrome / Safari 标记误判为 Chrome / Safari；Safari 版本取 `Version/`，Chrome / Edge / Opera / Firefox / Samsung 取各自产品标记版本。
  - `os`：iOS（`iPhone`/`iPad`/`iPod`，版本取 `OS x_y`）、Android（版本取 `Android x`）、ChromeOS（版本取 `CrOS <架构> <版本>`）、Windows（`Windows NT x.y`）、macOS（`Mac OS X 10_15_7` 归一为 `10.15.7`）、Linux（无版本）；Windows Phone 与 BSD / Solaris 等记 `other`。不做 UA 之外的推断（例如 iPadOS 桌面模式伪装成 Macintosh 时按 macOS 记录）。
  - 版本必须是 1–4 段、每段最多 6 位数字且总长不超过 32（与写入契约和数据库约束一致），否则该版本记为 null；有版本时必有对应浏览器或系统类型。
  - 解析只在请求内做有界正则匹配，输入长度上限 1024 字符。

## 写入约定（后续业务接入使用）

- 共享契约在 `@loom/contracts/operation-logs`：`operationLogEventSchema` 校验封闭类型、动作与结果/原因码矩阵、对象与目标规则、字段名白名单。可用 `emptyOperationLogClient()` 作为尚未采集客户端信息时的全空占位。
- 域名 / 站点 / 账号模块接入时直接复用请求级采集器：路由在请求内调用一次 `operationLogClient.fromRequest(c)` 取得普通客户端快照，随业务参数传给服务层（不要把 `Context`、请求对象、令牌或原始 UA 传进服务，也不要存到模块级变量）；服务层确认业务结果后调用 `record({ ...event, ...client })` 并等待完成。只对契约列出的真实成功 / 失败 / 部分完成事件写入；未认证、只读、校验失败、限流或没有实际变化的操作不写，不在中间件或通用路由上给所有请求打点。`record` 的返回值和固定告警由入口统一处理，调用点不改变业务结果、不重复告警或记录错误。
- 共用安全写入口：`createOperationLogService(db, { now }).record(event)`。时间由服务端生成（不接受外部时间戳）；校验失败、存储异常或时钟异常都只输出一条固定的服务端告警（不含事件载荷、原始异常或敏感数据）并返回 `false`，不抛出。后续业务接入必须先完成业务，再调用写入口；不得因为返回 `false` 把已成功的业务改成失败，也不得在接入点重复打印告警或错误（避免双报）。实际没有增减的操作不要调用写入口。
- 动作/结果/原因码矩阵：
  - 认证：`setup`（success / failure：already_setup、invalid_setup_token、setup_token_unconfigured、invalid_input）、`login`（success / failure：invalid_credentials、locked_out、not_setup、invalid_input）、`logout`（仅 success，有效退出才记录）。
  - 域名：`create`、`update`、`delete`、`batch_delete`（单事件，成功时 `targets` 必须是完整快照，1–1000 条且编号不重复；`batch_conflict` 同样要求快照）。
  - 站点：`create`、`update`、`delete`、`toggle_active`（`changed_fields` 只能是 `['is_active']`）、`batch_delete`（同域名 1–1000 条，失败 `batch_conflict` / `batch_too_large` 要求快照）、`set_accounts`（见下）。
  - 账号：`create`、`update`、`delete`、`toggle_active`（`changed_fields` 只能是 `['is_active']`）。
  - 通用失败原因码：`invalid_input`、`invalid_id`、`not_found`、`duplicate_name`、`batch_conflict`、`batch_too_large` 及兜底 `internal_error`。成功事件不得带原因码；失败/部分完成必须带固定原因码。
- 站点账号名单（`sites:set_accounts`）：
  - 只有实际发生增 / 移账号才写日志；名单设置前后没有实际变化时不产生日志。
  - `success`：必须带站点编号 `object_id`、站点名称快照 `object_name`，以及非空 `targets`（账号编号 + `added`/`removed`，编号不重复）。清空已有名单是一次全为 `removed` 的非空变化；`targets: []` 与缺失均拒绝。
  - `partial`：仅此动作可用，原因码固定为 `partial_completion` 或 `internal_error`；同样必须带 `object_id` 与 `object_name`。已确认生效的增减放入非空 `targets`；确实无法获知明细时用 `targets: null`（或省略，规范化为 null）这一明确缺省值，此时列表 `target_count` 与详情 `targets` 均为 null，不得用空数组代替或虚构变更。
  - `failure`：`targets` 可省略（null）或给出非空的已尝试变化，不接受空数组；不强制站点编号与名称。
  - 数量与存储边界：`targets` 不套用 1000 项上限（一次 1000 个移除加 1000 个新增应作为一条事件完整记录 2000 项；旧名单经账号侧挂载也可能超过 1000）；唯一上限是 `OPERATION_LOG_TARGETS_MAX_BYTES = 1,000,000` 字节（UTF-8，按 D1 单行 / 字符串 2,000,000 字节上限留余量）。超出时写入口返回 `false` 并告警，不截断、不拆成多条事件，业务结果不受影响。读写共用同一边界与目标不变式。
- 成功单对象事件必须带 `object_id`，域名/站点还必须带当时名称快照；`create`/`update`/`toggle_active` 成功须带非空 `changed_fields`，`delete` 成功不带 `changed_fields`；未成功的单对象事件不带 `changed_fields`。
- `batch_delete` 成功必须带非空 `targets`；`set_accounts` 成功必须带非空 `targets`，`partial` 可带非空 `targets` 或用 null 表示明细不可知。账号目标只接受 `type`、`id`、`change`，不接受名称、登录名或邮箱等任何额外键。
- 契约与数据库 CHECK 的分工：CHECK 只兜底列级结构（枚举取值、JSON 数组、编号范围、文本长度、成功/失败原因码空值搭配等）；动作/结果/原因码矩阵、字段名白名单、对象必填、目标类型/方向/唯一性/非空/项数与字节上限等完整规则由共享契约在写入口执行；读取解析同样校验目标形状、`change`、编号唯一性、非空与同一字节边界，保证合法写入都能完整回读。完整对照见[数据库表设计](database-schema.md#operation_log--操作日志)。

## 只读查询 API（前端握手）

两个接口都要求已认证会话（Cookie），未认证返回 `401 { error: 'unauthorized' }`。不提供任何外部新增、修改、删除入口（写方法落到 404）。

### `GET /api/operation-logs`

| 参数       | 语义                                                                                                                                                                                                                                                                                     |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `range`    | `today` / `7d` / `14d` / `30d`，缺省 `7d`。`7d`、`14d`、`30d` 为截至服务器当前时刻的 N×24 小时；`today` 为本地当日零点至服务器当前时刻。服务端最大窗口固定 30×24 小时。                                                                                                                  |
| `tzOffset` | 本地时间相对 UTC 的分钟偏移，东为正（即前端 `-new Date().getTimezoneOffset()`；UTC+8 传 `480`，UTC-5 传 `-300`），范围 -840..840。仅 `range=today` 必填并参与固定偏移的日界计算（不处理夏令时切换）；其余范围不参与计算，但提供时仍须在 -840..840 内，非法值返回 400（并非忽略非法值）。 |
| `result`   | `success` / `failure` / `partial`；`partial` 可筛出部分完成的站点账号名单事件。                                                                                                                                                                                                          |
| `module`   | `auth` / `domains` / `sites` / `accounts`。                                                                                                                                                                                                                                              |
| `action`   | `setup` / `login` / `logout` / `create` / `update` / `delete` / `toggle_active` / `batch_delete` / `set_accounts`；可与 `module` 独立或叠加使用。                                                                                                                                        |
| `q`        | 去除首尾空格后最多 253 个字符，空白视为未提供。同时匹配单对象名称快照与批量目标中的域名/站点名称（ASCII 不区分大小写；按字面子串匹配，`%`、`_` 与反斜线均不作通配符或转义符，完整长度搜索在 Node SQLite 与本地/Cloudflare D1 上结果一致）；不搜索账号编号、字段值或其它内容。            |
| `page`     | 页码，≥1，缺省 1。                                                                                                                                                                                                                                                                       |
| `pageSize` | 每页条数，1–100，缺省 20。                                                                                                                                                                                                                                                               |

排序固定为 `occurred_at DESC, id DESC`（最新优先，同一时间按编号稳定降序）。`400 { error: 'invalid_input', details: [{ path, message }] }` 表示查询参数不合法。

响应 `200`：

```json
{
  "logs": [
    {
      "id": 1,
      "occurred_at": "2026-12-25T12:00:00.000Z",
      "module": "domains",
      "action": "update",
      "result": "success",
      "reason_code": null,
      "client_ip": "203.0.113.7",
      "device_type": "desktop",
      "browser": "chrome",
      "browser_version": "131.0.6778.86",
      "os": "macos",
      "os_version": "15.1",
      "object_id": 12,
      "object_name": "example.com",
      "changed_fields": ["name"],
      "target_count": null
    }
  ],
  "total": 1,
  "page": 1,
  "pageSize": 20,
  "range": "7d",
  "from": "2026-12-18T12:00:00.000Z",
  "to": "2026-12-25T12:00:00.000Z"
}
```

- `total` 是应用时间窗口与全部筛选后的总数，不是当前页长度。`from`/`to` 是实际生效的 UTC 时间界（含两端，不会包含未来记录）。
- 列表项不含 `targets`，批量删除与站点账号名单事件只给 `target_count`（`targets` 为 null 时 `target_count` 也为 null）。

### `GET /api/operation-logs/:id`

- 编号必须是无前导零的正十进制安全整数（`1`–`9007199254740991`），否则返回 `400 { error: 'invalid_id' }`；`0x10`、`1e2`、`+1`、`1.0`、带空格或前导零等写法均拒绝。
- 只返回最近 30×24 小时内（且不晚于服务器当前时刻）的记录；窗口外或不存在统一返回 `404 { error: 'not_found' }`。
- 响应为列表项字段再加上 `targets`：单对象/认证/未记录目标的失败事件为 null；批量删除与站点账号名单为完整目标快照数组，顺序与写入时一致、不截断。`partial` 未提供已确认明细（`targets: null`）时详情 `targets` 与列表 `target_count` 均为 null。

## 过期清理（30×24 小时）

查询可见性与物理清理是两件事：

- **查询立即不可见**：列表按实际时间窗口过滤（最大 30×24 小时），详情只返回最近 30×24 小时内且不晚于当前时刻的记录。更早的行从窗口划出的那一刻起就读不到，不依赖后台清理是否已经执行；即使清理失败或暂停，读取过滤仍然独立生效。
- **物理删除条件**：每轮清理在开始时只读取一次时钟，得到本轮固定截止时间 `cutoff = now - 30×24 小时`；所有批次都使用同一截止时间，只删除 `occurred_at < cutoff` 的行，恰在 `cutoff` 及之后的记录保留（与查询窗口含下界一致）。`occurred_at` 为 24 字符 ISO UTC 文本，按文本序比较即时间序。
- **单条语句、按时间索引、有界分批**：`packages/database/src/operation-logs.ts` 的 `deleteExpiredBefore` 执行单条 `DELETE … WHERE id IN (SELECT id … WHERE occurred_at < ? ORDER BY occurred_at ASC, id ASC LIMIT ?) RETURNING id`，子查询走 `idx_operation_log_occurred_at_id` 覆盖索引，只访问 `operation_log` 一张表；以 `RETURNING id` 统计实际删除行，不依赖两端的 `changes` 口径。默认每批 500 行、每轮最多 20 批（10,000 行），循环受批次数上限约束；删满一轮后仍有积压则留给下一轮继续追赶。重复执行幂等。
- **固定告警**：清理异常只在服务层输出一次 `operation_log 过期清理失败，稍后重试`（不含截止时间、原始异常、日志内容或其它敏感数据）并返回失败结果，不抛出；不影响正常业务响应，也不掩盖迁移失败。

触发时机（共享控制器 `createOperationLogCleanup`，使用可注入时钟；同一控制器内并发调用共享进行中的一轮，不重复启动）：

- **Node / Docker**：入口在 `openSqliteDatabase` 完成迁移后创建控制器并启动调度：立即清理一次，此后每 24 小时一次；定时器调用 `unref()`，不阻止进程退出。进程或容器停止期间不会清理。
- **Cloudflare Workers**：`wrangler.jsonc` 内置每日 Cron（UTC 03:00，`0 3 * * *`）触发 `scheduled`；无需手动配置，无请求也会运行。`scheduled` 先执行与 `fetch` 共用的迁移就绪检查（首次触发早于任何请求时也会自动迁移），再等待本轮清理完成；迁移失败向上抛出交由平台记录，不当作清理失败吞掉。
- **读访问兜底**：仅在已认证且成功的操作日志列表 / 详情读取后触发，由控制器按内存时钟限频（同一控制器即同一 Node/Docker 进程或单个 Worker isolate 内至少间隔 1 小时；多个 isolate 各自计时），在响应之外后台执行一轮同样有界的清理；Worker 通过 `executionCtx.waitUntil` 等待后台任务，Node 不阻塞响应。每轮在开始时固定本次事件的数据库适配器，本轮所有批次都使用同一适配器。限频检查只在内存中进行，不为每个请求查库或写库；失败隔离不影响响应。

局限：

- 物理清理只保证在 Node/Docker 进程存活期间按启动与每 24 小时执行，以及 Worker 事件实际触发时执行。Cloudflare Cron 延迟或未触发、容器长期停机或期间无人读取日志时，过期行可能暂时留在库里，但查询仍按窗口过滤；恢复后由后续轮次分批追赶，积压大于单轮上限时需要多轮完成。
- Node 多进程或多个 Worker isolate 之间没有分布式锁；并发删除依靠幂等条件语句安全收尾，由单实例内去重避免重复启动。
- 清理只删除当前数据库中的过期行，不擦除 Cloudflare D1 Time Travel、导出备份或其它数据库副本中的历史数据；SQLite 文件空间也未必在删除后立即收缩。
- 本机已用自动化测试覆盖 Node SQLite、本地 D1（Miniflare）与本地 Worker scheduled 触发；真实 Cloudflare 账号上的 Cron 触发与生产 D1 行为尚未验证。
