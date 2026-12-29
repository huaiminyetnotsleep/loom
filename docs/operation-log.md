# 操作日志（基础设施、业务接入与只读查询）

本功能包含操作日志的数据库表、共享写入契约、服务端安全写入口、请求级客户端来源采集、认证与域名 / 站点 / 账号业务写入点接入、受保护的只读查询 API、30×24 小时过期清理，以及侧栏「系统 → 操作日志」（`/logs`）的列表与详情页。认证事件与业务事件都会自动产生日志；页面按[系统时区](system-time-zone.md)解释「今天」和显示时间。

## 存储与安全边界

- 表与索引见[数据库表设计](database-schema.md#operation_log--操作日志)；迁移 `0026`–`0028` 单文件单语句，Worker 迁移清单由生成脚本维护。
- 不建业务外键：域名、站点、账号删除后，日志仍按当时的对象编号与名称快照可读。
- 封闭集合：`module`（auth / domains / sites / accounts）、`action`、`result`（success / failure / partial）、固定 `reason_code`、设备类型 / 浏览器 / 操作系统枚举。未知值一律拒绝。
- 只记录已知变更字段名（`changed_fields`），不记录字段值；不记录请求体、原始异常、密码、令牌、Cookie、登录名、邮箱、密码库位置、备注内容或原始 User-Agent。
- 目标快照：单对象事件用 `object_id` 与 `object_name`（账号只有编号，`object_name` 恒为 null；认证事件没有对象）。批量删除、站点账号名单与账号更新关联站点用 `targets` 数组：批量删除的域名/站点目标为 `{ type, id, name }`（域名名称须符合规范化域名格式，站点名称为去首尾空格后 1–50 字符），站点账号名单为账号 `{ type: 'account', id, change: 'added' | 'removed' }`，账号更新关联站点为站点 `{ type: 'site', id, change: 'added' | 'removed' }`（不带名称，仅成功且 `site_ids` 变化时出现）。`targets` 只要出现就必须是非空数组（`[]` 一律拒绝），因此任何合法写入都能在列表与详情回读。
- 仅启停事件用受限方向标识区分启用与停用：站点/账号 `toggle_active` 成功的 `changed_fields` 为 `['is_active', 'is_active:enabled']` 或 `['is_active', 'is_active:disabled']`，不保存字段值或前后状态；旧记录只有 `['is_active']` 时方向未知，不得根据当前实体状态猜测。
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

## 业务事件（域名、站点、账号已接入）

路由与服务沿用现有分层，不为日志引入新请求路径：

- 域名、站点、账号的写路由在请求内调用一次共享采集器的 `fromRequest(c)`，把普通客户端快照（`OperationLogClientFields`）传给服务层；不把 `Context`、原始请求、原始 UA 或令牌传进服务，也不在采集器或服务中保存跨请求可变状态。读接口、收藏与排序等不采集、不调用写入口。
- 服务层先完成原有业务与规范化，再按实际结果在确认后 `await record({ ...event, ...clientFieldsOf(client) })`；每个事件都带请求级客户端来源。写入口返回 `false` 或采集器的平台适配器异常都不改变业务状态码、响应或数据库结果；接入点不重复告警、不打印原始异常，也不把成功的业务改成失败。
- 仅记录以下动作与结果（当前不写校验 / 权限 / 未找到 / 重复 / 冲突 / 超限等失败事件，也不使用契约预留的失败事件槽位）：

| 模块     | 动作与结果                                                                                                                              | 触发                                                                                       |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| domains  | `create` success、`update` success、`delete` success、`batch_delete` success                                                            | 实际新建、规范化后有字段变化的编辑、确实删除一行、确实删除 1–1000 行的批量删除             |
| sites    | `create` success、`update` success、`toggle_active` success、`delete` success、`batch_delete` success、`set_accounts` success / partial | 实际新建、编辑、仅启停、确实删除一行、批量删除 1–1000 行、站点账号名单的实际增减与部分完成 |
| accounts | `create` success、`update` success、`toggle_active` success、`delete` success                                                           | 实际新建、编辑、仅启停、确实删除一行；账号事件只有编号，`object_name` 恒为 null            |

- 通知渠道、通知设置与系统时区不在上表模块中：新建、更新、删除通知渠道，保存通知设置，以及保存系统时区都不写操作日志。通知渠道的变更在请求内直接入队通知，见[通知](notifications.md)；系统时区见[系统时区](system-time-zone.md)。
- 实际变化与归因（只依据本请求已确认的写入与规范化快照，不让事后的整行回读决定归因）：
  - 单对象 `update` 只把白名单中确实变化的字段名按固定顺序写入 `changed_fields`，不写字段值。域名与站点比较更新前读取的记录与本次请求合并后的规范化快照（`existing → merged`）；账号只比较本请求实际提供的字段与更新前记录（`undefined` 表示未提供、不参与比较，`null` 表示显式清空），另一请求并发修改的未提供字段不会被归因到本请求。同值 PATCH、只刷新 `updated_at`、规范化后等价的输入不写日志。站点与账号的混合编辑（包括同时改 `is_active` 和其他字段）只记一条 `update` 并列出全部变化字段，不再额外记 `toggle_active`；只有 `is_active` 是唯一实际变化时才记 `toggle_active`，同值启停不记。
  - `toggle_active` 的方向写在 `changed_fields` 第二项：启用为 `['is_active', 'is_active:enabled']`，停用为 `['is_active', 'is_active:disabled']`，不保存前后值或当前状态。旧记录可能只有 `['is_active']`，仍可读取展示但方向未知；任何读取方都不得根据当前实体状态反推方向。
  - 域名更新日志的 `object_name` 取本请求合并后的规范化名称 `merged.name`，`changed_fields` 也只按 `existing → merged` 计算，不使用更新后的整行回读；接口响应仍按既有语义返回更新后的回读结果。另一请求在 `UPDATE` 与回读之间改名或修改字段时，该请求自己的日志仍绑定它实际写入的快照，不会把并发写入的名称或字段算到自己头上。
  - 账号修改关联站点时，仅当 `site_ids` 相对更新前有站点集合的实际增删才在 `targets` 记录站点编号增减：每项为 `{ type: 'site', id, change: 'removed' | 'added' }`，先列全部 `removed`（编号升序）再列全部 `added`（编号升序），不保存站点名称、站点内容或字段值；`changed_fields` 仍只含字段名 `site_ids`（与其他变化字段并列），事件仍是一条账号 `update`。纯顺序调整（站点集合不变，仅数组顺序不同）保留现有业务行为：仍视为 `site_ids` 字段变化并记一条 `update`，但集合没有增删，不产生 `targets`（`target_count` 为 null），不虚构新增或移除目标；仅 `site_ids` 未变化（含顺序相同）时不带 `targets`。
  - 账号更新的日志专用预读（读取更新前账号）抛错时不阻断业务：原有校验、写入和响应语义不变。若随后更新确实成功却拿不到更新前状态，无法判断实际差异，只输出一次固定脱敏告警 `operation_log 账号更新前状态读取失败，变更未记录`（不含账号编号、请求内容或原始异常），不写入事件，也不伪造变更；更新未成功时该预读失败不产生告警或事件。
  - 仍存在的同字段竞态边界：更新前的读取与 `UPDATE` 是两条独立语句，没有跨请求事务或行锁。另一请求若在本请求读取之后、写入之前修改同一个字段，本请求的差异归因以读取到的更新前状态与本次规范化写入快照为准，可能与写入瞬间的库内值不一致；同一字段的实际竞争结果不由日志强一致地归因。创建事件绑定插入语句实际写入的规范化数据与插入编号，不依赖插入后的整行回读，另一请求在插入与回读之间修改同一新行不会影响该创建事件。本次不修复原有的整行覆盖或全局事务问题，操作日志只承诺按本请求读取到的快照与规范化写入归因，不承诺强一致或精确反映并发交错后的最终行。
  - `create` 的对象编号、名称、`changed_fields` 与客户端来源都取本次实际插入的规范化数据与插入编号，不从插入后的整行回读推断；另一请求在插入与回读之间改名或补写字段不会混入创建事件。`changed_fields` 记录实际写入且有意义的字段名：域名必含 `name`、`expires_on`，另含非 null 的 `notes`、`registered_on`、四个关联编号与金额 / 币种，非空 `tags`，`is_free` 仅在 true 时列出；站点必含 `name`、`url`，另含非 null 的 `category`、`icon_url`、`notes`，`is_active` 仅在 false 时列出（新建默认 true）；账号必含 `identifier`，另含非 null 的 `name`、`email`、`password_location`、`notes`，非空 `tags`、`site_ids`，`is_active` 仅在 false 时列出。字段顺序与白名单一致，不包含默认空值。
  - 单对象 `delete` 在删除行确认存在时记录 `object_id` 与删除时的实际名称快照（域名 / 站点），不带 `changed_fields`；账号只记编号且不记录名称。历史不设业务外键，对象删除后日志仍可按原编号、名称与客户端信息读取。
  - `batch_delete` 成功只记一条事件：`object_id` / `object_name` / `changed_fields` 为 null，`targets` 为请求顺序的完整删除目标快照（域名 / 站点 `{ type, id, name }`，名称取删除语句 `RETURNING` 回来的实际被删行），`target_count` 等于目标数。重放或快照冲突（`batch_conflict`）、批量 JSON 超过字节预算（`batch_too_large`）、超过 1000 条或空列表、写入结果与请求数量不符时都不写日志，也不改变原有 409 / 400 语义与原子性。
  - 仓储的删除、站点 / 账号更新与名单两步写入改用 `RETURNING`（仍是 `packages/database` 内的单条 SQL），直接取得实际被删行或实际受影响的账号编号，不依赖两端口径不同的 `changes`（D1 会包含触发器 / 外键连带行，Node 不包含）。外键或触发器带来的被动变化（例如删除站点时触发器清空账号的站点关联、修改账号站点时触发器清空域名的关联账号）不产生额外日志。
  - 站点账号名单（`sites:set_accounts`）：先移除后添加的两步 `UPDATE` 各自 `RETURNING` 实际改动账号编号；完整流程仍不使用事务，保持原有并发与幂等行为。事件的站点名称（`object_name`）取请求预读时读到的站点名称快照，变化明细（`targets`）以两步写入实际 `RETURNING` 的结果为准（回读核对只决定成功或部分完成，不用于推断增减）。回读名单与实际请求一致且确有增减时记一条 `success`，`targets` 先列已移除编号（升序）再列已添加编号（升序），每项为 `{ type: 'account', id, change: 'removed' | 'added' }`；重复设置相同名单不记。清空名单记全部 `removed`；一次替换可同时包含大量移除与新增（例如 1000 移除 + 1000 新增共 2000 项仍是一条事件，不受批量删除 1000 项上限限制，只受 `OPERATION_LOG_TARGETS_MAX_BYTES` 约束）。
  - 站点账号名单的 `partial`：仅当已确认至少一个账号实际变更、随后添加语句抛错、回读抛错或回读名单与请求不一致时记录一条，带站点编号、请求预读时的名称快照与已确认生效的增减明细；第二步抛错或回读抛错时原因码为 `internal_error`（保留原 500 异常行为），回读不一致时原因码为 `partial_completion`（保留原 400 `invalid_input` 与固定文案）。移除与添加都未实际改动、或站点在写入前已被并发删除导致没有任何已确认变化时不写任何成功或部分完成日志。现有实现在写 `partial` 时总能通过 `RETURNING` 得知已确认明细，因此不会写入 `targets: null`；契约仍保留该缺省用于确实不知明细的情况（新记录也可能因该缺省而为 `targets: null`，前端不得据此推断一定是旧记录）。

### 前端展示依赖的事件契约

- 所有展示数据来自既有 `GET /api/operation-logs` 与 `GET /api/operation-logs/:id`，列表项含 `module`、`action`、`result`、`reason_code`、`object_id`、`object_name`、`changed_fields`、`target_count` 与客户端字段，详情额外含 `targets`；日志不保存字段值、请求体、名称以外的对象内容或原始 UA，界面不能展示修改前后值。
- 展示文案可按以下封闭集合建立映射：域名 `create` / `update` / `delete` / `batch_delete`；站点 `create` / `update` / `toggle_active` / `delete` / `batch_delete` / `set_accounts`；账号 `create` / `update` / `toggle_active` / `delete`。`result` 为 `success` 或站点名单的 `partial`，`partial` 原因码为 `partial_completion` 或 `internal_error`；成功事件 `reason_code` 为 null。
- 单对象事件展示对象编号与名称快照：域名和站点有名称，账号 `object_name` 为 null，只能展示编号（如 `#12`）；`changed_fields` 只用于映射字段名标签，不提供字段值。`delete` 与 `batch_delete` 不展示 `changed_fields`，删除后名称仍可从日志读取。普通单对象事件详情 `targets` 为 null；账号 `update` 改关联站点时例外（见下）。
- 仅启停（站点 / 账号的 `toggle_active`）：`changed_fields` 为 `['is_active', 'is_active:enabled']` 表示启用、`['is_active', 'is_active:disabled']` 表示停用，展示为「启用」/「停用」；不要从当前实体状态补方向。旧记录仅有 `['is_active']` 时方向未知，应展示为中性的状态切换（如「切换启用状态」/ 方向未知），不猜测启用或停用。
- 账号 `update` 修改关联站点：`object_id` 为账号编号、`object_name` 恒为 null；`changed_fields` 含 `site_ids`（可能与其他变化字段并列）；列表用 `target_count` 展示站点目标数，详情 `targets` 每项为 `{ type: 'site', id, change: 'added' | 'removed' }`，顺序为先全部移除（编号升序）再全部新增（编号升序），不包含站点名称，界面以编号展示（如站点 `#12` 移除 / 新增）。`targets` 为 null（`target_count` 也为 null）时视为明细不可用；新写入的记录也可能为 null（例如仅做 `site_ids` 纯顺序调整而没有实际增删目标，或契约保留的明细不可知缺省），并不只有旧记录才会为 null。前端不得从 `targets: null` 推断它一定是旧记录，也不得推断具体顺序或曾新增 / 移除哪些站点，更不得按账号当前关联站点反推。
- `batch_delete`：`object_id`、`object_name`、`changed_fields` 为 null；列表用 `target_count` 展示数量，详情 `targets` 为按请求顺序排列的完整域名 / 站点快照（1–1000 项），每项含 `type`、`id`、`name`，可按 `type` 映射“域名 / 站点”。
- `set_accounts`：`object_id` 为站点编号、`object_name` 为站点预读时的名称快照，`changed_fields` 为 null。列表用 `target_count`；详情 `targets` 每项为 `{ type: 'account', id, change }`，`change` 为 `added` / `removed`；顺序为先全部移除（编号升序）再全部新增（编号升序），清空名单时全部为 `removed`。`partial` 的 `targets` 在当前写入路径中为已确认明细（非空数组）；若按契约读取到 `targets: null`，列表 `target_count` 与详情 `targets` 同时为 null，应展示为“明细不可用”，不得从 null 推断它一定是旧记录，也不得推断具体顺序或增减目标。`targets` 不套用 1000 项上限，站点名单事件可超过 1000 项，前端不应截断或按批量删除上限假设。
- 客户端来源字段全部可空：没有可信 IP 或无法识别设备 / 浏览器 / 系统时显示占位符；缺失的版本字段不要拼接。`occurred_at` 为服务端 UTC ISO 时间，前端按[系统时区](system-time-zone.md)换算展示：按发生时刻在该时区的实际偏移计算（IANA 地区时区应用当时的历史夏令时，旧版固定偏移用保存的分钟数），不用浏览器或主机时区兜底；详情同时展示偏移与 UTC 时间。

本地自动化测试 `apps/api/test/database/business-operation-log.test.ts` 在 Node SQLite 与本地 D1 上验证上述成功、无变化、失败不记、批量 1–1000、名单 2000 项替换、部分完成、删除历史、敏感信息隔离、写入失败隔离及并发客户端来源；并通过受控代理在精确 SQL 边界插入另一请求写入，覆盖域名 / 站点 / 账号创建在插入与回读之间被并发改名或补写字段时仍只记录实际插入的快照与编号、账号同值 / 仅启停 / 显式清空 / 站点关联的归因、域名更新名称与字段绑定请求快照而非回读、账号预读失败固定告警且不伪造事件、站点名单回读失败记 `partial` / `internal_error` 与移除失败不记事件。`operation-logs-time-zone.test.ts` 另在 Node SQLite 与本地 D1 上覆盖 `today` 的系统时区自然日、夏令时与历史偏移、响应快照、`tzOffset` 校验但忽略，以及时区损坏或不可用时只有 `today` 失败而滚动查询、详情、登录、写入与清理仍可用。真实部署环境验证见[部署验证](deployment-validation.md)。

## 客户端来源采集（请求级，认证与业务路由共用）

- 采集器在 `apps/api/src/modules/operation-logs/client.ts`：`createOperationLogClientCollector(clientIdentity)` 在 `createApp` 内创建一次并传给认证、域名、站点、账号路由。采集器不保存请求、身份或 UA 状态；每次调用返回一份普通字段快照（`OperationLogClientFields`），由路由传给服务层，不存在跨请求可变全局。
- 路由按需调用 `fromRequest(c)`；登录路由已为限速取得可信来源时用 `fromTrustedAddress(c, identity)` 复用同一结果，避免重复调用平台适配器。采集阶段的平台适配器抛错、返回缺失 / 非法地址，或运行时返回非字符串值（null、数字、布尔、对象等），都只把 `client_ip` 降级为 null（非字符串来源仅不保存该原值），事件仍按其余字段照记，不抛错、不改变业务结果。登录限速仍按原适配器取值决定来源键与错误行为：原有登录流程在限流取来源阶段直接调用平台适配器，该阶段抛错仍按既有行为使登录失败，与采集器在日志采集阶段把 `client_ip` 降级为 null 不同（这里仅说明，不修改认证限流）。
- `client_ip` 只来自 `AppOptions.clientIdentity`：Node/Docker 的 `nodeAppOptions`（直连时取连接远端地址；仅在 `LOOM_TRUST_PROXY=1` 时取 `X-Forwarded-For` 最后一项，开关语义与提示不变），Worker 取 Cloudflare 边缘覆盖的 `CF-Connecting-IP`。采集器自身不读取 `X-Forwarded-For`、`X-Real-IP` 等任意转发头；未配置平台适配器时 `client_ip` 恒为 null。地址去除首尾空白后按共享契约的 IPv4/IPv6 校验，非法、超长（>45 字符）或带端口 / 括号 / 多值等一律降级为 null。
- 设备信息来自客户端自报的 `User-Agent`，只输出封闭枚举与版本，不保存原始 UA，不调用外部查询或缓存：
  - 缺失、空白、含控制字符、超过 1024 个字符或无法识别时，设备类型 / 浏览器 / 系统及版本全部为 null（事件仍记录）。
  - `device_type`：爬虫与自动化客户端（如 Googlebot、bingbot、HeadlessChrome）记 `bot` 且不推断浏览器 / 系统；iPad、平板标记或未带 `Mobile` 的 Android 记 `tablet`；iPhone/iPod、带 `Mobile` 的 Android、Windows Phone 等记 `mobile`；Windows NT、Macintosh、X11、Linux、CrOS 记 `desktop`；其余仅能识别浏览器或系统时记 `other`，无法识别时 null。
  - `browser` 按顺序识别 Edge（`Edg/`、`EdgA/`、`EdgiOS/`、旧 `Edge/`）、Opera（`OPR/`、`OPiOS/`、`OPT/`、旧 `Opera/`）、Samsung Internet、已知的其它浏览器 / 应用内 WebView（Vivaldi、YaBrowser、UCBrowser、微信 / Line / Facebook / Instagram 等）→ `other`、Firefox（含 `FxiOS/`）、Chrome（含 `CriOS/`）、Safari（仅 Apple 平台的 `Version/` + `Safari/`）；其余仅带 WebKit / Gecko 标记的记 `other`。先识别派生浏览器，避免把内嵌 Chrome / Safari 标记误判为 Chrome / Safari；Safari 版本取 `Version/`，Chrome / Edge / Opera / Firefox / Samsung 取各自产品标记版本。
  - `os`：iOS（`iPhone`/`iPad`/`iPod`，版本取 `OS x_y`）、Android（版本取 `Android x`）、ChromeOS（版本取 `CrOS <架构> <版本>`）、Windows（`Windows NT x.y`）、macOS（`Mac OS X 10_15_7` 归一为 `10.15.7`）、Linux（无版本）；Windows Phone 与 BSD / Solaris 等记 `other`。不做 UA 之外的推断（例如 iPadOS 桌面模式伪装成 Macintosh 时按 macOS 记录）。
  - 版本必须是 1–4 段、每段最多 6 位数字且总长不超过 32（与写入契约和数据库约束一致），否则该版本记为 null；有版本时必有对应浏览器或系统类型。
  - 解析只在请求内做有界正则匹配，输入长度上限 1024 字符。

## 写入约定（已用于认证与业务接入）

- 共享契约在 `@loom/contracts/operation-logs`：`operationLogEventSchema` 校验封闭类型、动作与结果/原因码矩阵、对象与目标规则、字段名白名单。可用 `emptyOperationLogClient()` 作为尚未采集客户端信息时的全空占位。
- 域名 / 站点 / 账号模块按上述业务事件接入：路由在请求内调用一次 `operationLogClient.fromRequest(c)` 取得普通客户端快照，随业务参数传给服务层（不要把 `Context`、请求对象、令牌或原始 UA 传进服务，也不要存到模块级变量）；服务层确认业务结果后调用 `record({ ...event, ...clientFieldsOf(client) })` 并等待完成。只对契约列出的真实成功 / 失败 / 部分完成事件写入；未认证、只读、校验失败、限流或没有实际变化的操作不写，不在中间件或通用路由上给所有请求打点。`record` 的返回值和固定告警由入口统一处理，调用点不改变业务结果、不重复告警或记录错误。
- 共用安全写入口：`createOperationLogService(db, { now }).record(event)`。时间由服务端生成（不接受外部时间戳）；校验失败、存储异常或时钟异常都只输出一条固定的服务端告警（不含事件载荷、原始异常或敏感数据）并返回 `false`，不抛出。业务接入必须先完成业务，再调用写入口；不得因为返回 `false` 把已成功的业务改成失败，也不得在接入点重复打印告警或错误（避免双报）。实际没有增减的操作不要调用写入口。
- 动作/结果/原因码矩阵：
  - 认证：`setup`（success / failure：already_setup、invalid_setup_token、setup_token_unconfigured、invalid_input）、`login`（success / failure：invalid_credentials、locked_out、not_setup、invalid_input）、`logout`（仅 success，有效退出才记录）。
  - 域名：`create`、`update`、`delete`、`batch_delete`（单事件，成功时 `targets` 必须是完整快照，1–1000 条且编号不重复；`batch_conflict` 同样要求快照）。
  - 站点：`create`、`update`、`delete`、`toggle_active`（`changed_fields` 为 `['is_active', 'is_active:enabled']` 或 `['is_active', 'is_active:disabled']`；旧形状 `['is_active']` 在读写契约中仍兼容解析，当前服务只写入带方向的两项形式）、`batch_delete`（同域名 1–1000 条，失败 `batch_conflict` / `batch_too_large` 要求快照）、`set_accounts`（见下）。
  - 账号：`create`、`update`（可携带站点关联增减的 `targets`，见下）、`delete`、`toggle_active`（同站点方向标识；旧形状 `['is_active']` 在读写契约中仍兼容解析）。
  - 通用失败原因码：`invalid_input`、`invalid_id`、`not_found`、`duplicate_name`、`batch_conflict`、`batch_too_large` 及兜底 `internal_error`。成功事件不得带原因码；失败/部分完成必须带固定原因码。
- 启停方向标识：`is_active:enabled` / `is_active:disabled` 只在站点 / 账号的 `toggle_active` 成功事件中以固定两项 `['is_active', 方向]` 出现，不接受单列方向、倒序、两个不同方向并列、出现在 `update` / `create` 或其他模块（重复项沿用现有字段数组去重归一）；方向是封闭标记而非字段值，不保存启用前后状态。
- 账号更新目标（`accounts:update`）：只有成功事件且 `changed_fields` 含 `site_ids` 时可带非空 `targets`；每项必须是带 `change` 的站点目标 `{ type: 'site', id, change }`，编号全局唯一，不接受 `name`、其他键、账号目标或域名目标。其他单对象事件（除 `set_accounts` / `batch_delete` 各自规则）一律不接受 `targets`，批量删除与账号名单目标不能混入带 `change` 的站点目标。成功写入由服务层把实际移除的站点编号按升序排在前面、实际新增的站点编号按升序排在后面；写入契约校验形状、唯一性与放置，不强制该顺序但读取展示按上述约定解释。
- 站点账号名单（`sites:set_accounts`）：
  - 只有实际发生增 / 移账号才写日志；名单设置前后没有实际变化时不产生日志。
  - `success`：必须带站点编号 `object_id`、站点名称快照 `object_name`，以及非空 `targets`（账号编号 + `added`/`removed`，编号不重复）。清空已有名单是一次全为 `removed` 的非空变化；`targets: []` 与缺失均拒绝。
  - `partial`：仅此动作可用，原因码固定为 `partial_completion` 或 `internal_error`；同样必须带 `object_id` 与 `object_name`。已确认生效的增减放入非空 `targets`；确实无法获知明细时用 `targets: null`（或省略，规范化为 null）这一明确缺省值，此时列表 `target_count` 与详情 `targets` 均为 null，不得用空数组代替或虚构变更。
  - `failure`：`targets` 可省略（null）或给出非空的已尝试变化，不接受空数组；不强制站点编号与名称。
  - 数量与存储边界：`targets` 不套用 1000 项上限（一次 1000 个移除加 1000 个新增应作为一条事件完整记录 2000 项；旧名单经账号侧挂载也可能超过 1000）；唯一上限是 `OPERATION_LOG_TARGETS_MAX_BYTES = 1,000,000` 字节（UTF-8，按 D1 单行 / 字符串 2,000,000 字节上限留余量）。超出时写入口返回 `false` 并告警，不截断、不拆成多条事件，业务结果不受影响。读写共用同一边界与目标不变式。
- 成功单对象事件必须带 `object_id`，域名/站点还必须带当时名称快照；`create`/`update`/`toggle_active` 成功须带非空 `changed_fields`，`delete` 成功不带 `changed_fields`；未成功的单对象事件不带 `changed_fields`。仅账号 `update` 成功且 `changed_fields` 含 `site_ids` 时可带非空的站点编号增减 `targets`（`{ type: 'site', id, change }`）；其他单对象事件的 `targets` 必须为 null（`set_accounts`、`batch_delete` 按各自规则）。
- `batch_delete` 成功必须带非空 `targets`；`set_accounts` 成功必须带非空 `targets`，`partial` 可带非空 `targets` 或用 null 表示明细不可知。账号名单目标只接受 `type`、`id`、`change`，不接受名称、登录名或邮箱等任何额外键；批量目标只能是不带 `change` 的域名 / 站点名称快照，不混入带 `change` 的站点目标。
- 契约与数据库 CHECK 的分工：CHECK 只兜底列级结构（枚举取值、JSON 数组、编号范围、文本长度、成功/失败原因码空值搭配等）；动作/结果/原因码矩阵、字段名白名单（含启停方向标识的固定位置与模块限制）、对象必填、`accounts:update` 站点目标与其他动作目标类型的隔离、目标类型/方向/唯一性/非空/项数与字节上限等完整规则由共享契约在写入口执行；读取解析同样校验目标形状、`change`、编号唯一性、非空、方向标识位置与同一字节边界，保证合法写入都能完整回读。完整对照见[数据库表设计](database-schema.md#operation_log--操作日志)。

## 只读查询 API 与页面显示

两个接口都要求已认证会话（Cookie），未认证返回 `401 { error: 'unauthorized' }`。不提供任何外部新增、修改、删除入口（写方法落到 404）。

### `GET /api/operation-logs`

| 参数       | 语义                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `range`    | `today` / `7d` / `14d` / `30d`，缺省 `7d`。`7d`、`14d`、`30d` 为截至服务器当前时刻的 N×24 小时滚动窗口，不读取系统时区、响应不带 `today`。`today` 按一次请求快照计算：读取一次生效系统时区，取服务器当前时刻在该时区的当地自然日起点（`localDayStart`，遵循夏令时与零点跳变）至当前时刻，并受 30×24 小时上限约束，即 `from = max(当地零点, 当前时刻 - 30×24 小时)`。响应附带 `today` 快照。服务端最大窗口固定 30×24 小时。 |
| `tzOffset` | **已废弃，仅兼容旧客户端**：可选，提供时必须是 -840..840 的整数（东为正），越界、非整数或非法值返回 400；即使 `range=7d/14d/30d` 也仍先校验。校验后一律忽略，不参与 `today` 的日界，也不能覆盖系统时区；新前端不发送。                                                                                                                                                                                                     |
| `result`   | `success` / `failure` / `partial`；`partial` 可筛出部分完成的站点账号名单事件。                                                                                                                                                                                                                                                                                                                                            |
| `module`   | `auth` / `domains` / `sites` / `accounts`。                                                                                                                                                                                                                                                                                                                                                                                |
| `action`   | `setup` / `login` / `logout` / `create` / `update` / `delete` / `toggle_active` / `batch_delete` / `set_accounts`；可与 `module` 独立或叠加使用。                                                                                                                                                                                                                                                                          |
| `q`        | 去除首尾空格后最多 253 个字符，空白视为未提供。同时匹配单对象名称快照与批量目标中的域名/站点名称（ASCII 不区分大小写；按字面子串匹配，`%`、`_` 与反斜线均不作通配符或转义符，完整长度搜索在 Node SQLite 与本地/Cloudflare D1 上结果一致）；不搜索账号编号、字段值或其它内容。                                                                                                                                              |
| `page`     | 页码，≥1，缺省 1。                                                                                                                                                                                                                                                                                                                                                                                                         |
| `pageSize` | 每页条数，1–100，缺省 20。                                                                                                                                                                                                                                                                                                                                                                                                 |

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
- 列表项不含 `targets`，批量删除、站点账号名单与账号更新关联站点事件只给 `target_count`（`targets` 为 null 时 `target_count` 也为 null）。
- 当 `range=today` 时，响应在上述字段之外多一个 `today` 快照，它的时区与当地日期同时用于该次查询的日界和页面解释；滚动范围没有该字段：

```json
{
  "logs": [],
  "total": 0,
  "page": 1,
  "pageSize": 20,
  "range": "today",
  "from": "2026-12-24T16:00:00.000Z",
  "to": "2026-12-25T12:00:00.000Z",
  "today": {
    "timeZone": { "kind": "iana", "name": "Asia/Shanghai" },
    "localDate": "2026-12-25"
  }
}
```

上例表示系统时区为 `Asia/Shanghai`，当地 12-25 从 `2026-12-24T16:00:00.000Z` 开始；旧版固定偏移会返回 `{"kind":"fixed-offset","offsetMinutes":…}`，未升级且无旧偏移的旧库返回 IANA `UTC`。

- `range=today` 读取系统时区失败时返回 500：`system_timezone_corrupted`（全局值或旧通知设置时区损坏）或 `system_timezone_unavailable`（存储或换算失败），不会回退 UTC、旧值或 `tzOffset`。`7d`/`14d`/`30d`、详情、登录、日志写入与清理都不读取系统时区，其时区损坏或不可用时仍正常工作。

### `GET /api/operation-logs/:id`

- 编号必须是无前导零的正十进制安全整数（`1`–`9007199254740991`），否则返回 `400 { error: 'invalid_id' }`；`0x10`、`1e2`、`+1`、`1.0`、带空格或前导零等写法均拒绝。
- 只返回最近 30×24 小时内（且不晚于服务器当前时刻）的记录；窗口外或不存在统一返回 `404 { error: 'not_found' }`。
- 响应为列表项字段再加上 `targets`：单对象/认证/未记录目标的失败事件通常为 null（账号更新关联站点时可为站点增减目标）；批量删除、站点账号名单与账号更新关联站点为完整目标快照数组，顺序与写入时一致、不截断。`partial` 未提供已确认明细（`targets: null`）时详情 `targets` 与列表 `target_count` 均为 null。
- 详情接口仍只返回保存的 UTC `occurred_at`，响应形状不变。页面详情把同一时刻换成三部分展示：当地 `YYYY-MM-DD HH:mm:ss`、该时刻在系统时区的偏移（如 `UTC+08:00`、`UTC-05:00`、`UTC+05:45`）、以及 `UTC YYYY-MM-DD HH:mm:ss`。偏移按发生时刻的规则计算（IANA 地区时区跨夏令时的历史记录也正确，旧版固定偏移用保存值），不是按当前时刻的偏移。系统时区缺失、不可用或损坏时，当地时间和偏移显示 `—`，UTC 时间仍按记录显示，不回退浏览器或主机时区。

### 页面时间显示与刷新

- 日志列表、卡片与详情中的所有时间都按系统时区在发生时刻的实际偏移换算。`range=today` 时，页面以列表响应的 `today` 快照作为筛选与展示的唯一依据，并显示 `今天按系统日期 <localDate> 计算`；滚动范围使用当前生效系统时区显示时间。
- 系统时区读取失败（首次加载或损坏等不可恢复错误）时，页面用共用的系统时区错误组件挡住列表，损坏时提供「前往系统设置修复」入口，不显示可能错误的日期或时间。首次读取失败且没有缓存时不会因重新聚焦自动重试，可手动重试、在网络重连后自动重取或重新加载页面。之前读到过有效值且只是网络、超时或服务暂不可用的刷新失败，会保留上次值并在页面上方显示紧凑提示「未能刷新系统时区。」及原因；此时重新聚焦、切回前台或网络重连会再次尝试刷新。
- 日期或系统时区变化会重新请求列表（同一天切换时区也会按新时区取数）；页面也会在重新聚焦、切回标签页、页面恢复或网络重连后重新请求。若客户端日期或时区与服务端 `today` 快照不一致，会立即重新读取系统日期并刷新列表校准；客户端日期比服务端快时，立即校准后还会在约 2 秒后追加一次有界复查（也计入次数上限）。同一客户端日期内最多校准 2 次；若与服务端快照对齐，计数会清零，之后再次不一致可重新校准。偏差较大或服务端日期领先时不会持续重试，达到次数上限后仍以服务端返回的快照为准，不会无限循环。滚动范围的响应没有 `today`，不执行这套自然日校准和延迟复查。
- 若 `range=today` 的响应缺少 `today` 或其中时区/日期无效，按列表加载失败处理，不自行补浏览器日期。只有明确的时区错误码（`system_timezone_corrupted` / `system_timezone_unavailable`）进入系统时区错误态；其它 500 仍按普通列表失败展示和重试。

## 过期清理（30×24 小时）

查询可见性与物理清理是两件事；窗口、截止与清理周期都是固定真实时长，不随系统时区或夏令时改变：

- **查询立即不可见**：列表按实际时间窗口过滤（最大 30×24 小时），详情只返回最近 30×24 小时内且不晚于当前时刻的记录。更早的行从窗口划出的那一刻起就读不到，不依赖后台清理是否已经执行；即使清理失败或暂停，读取过滤仍然独立生效。
- **物理删除条件**：每轮清理在开始时只读取一次时钟，得到本轮固定截止时间 `cutoff = now - 30×24 小时`；所有批次都使用同一截止时间，只删除 `occurred_at < cutoff` 的行，恰在 `cutoff` 及之后的记录保留（与查询窗口含下界一致）。`occurred_at` 为 24 字符 ISO UTC 文本，按文本序比较即时间序。
- **单条语句、按时间索引、有界分批**：`packages/database/src/operation-logs.ts` 的 `deleteExpiredBefore` 执行单条 `DELETE … WHERE id IN (SELECT id … WHERE occurred_at < ? ORDER BY occurred_at ASC, id ASC LIMIT ?) RETURNING id`，子查询走 `idx_operation_log_occurred_at_id` 覆盖索引，只访问 `operation_log` 一张表；以 `RETURNING id` 统计实际删除行，不依赖两端的 `changes` 口径。默认每批 500 行、每轮最多 20 批（10,000 行），循环受批次数上限约束；删满一轮后仍有积压则留给下一轮继续追赶。重复执行幂等。
- **固定告警**：清理异常只在服务层输出一次 `operation_log 过期清理失败，稍后重试`（不含截止时间、原始异常、日志内容或其它敏感数据）并返回失败结果，不抛出；不影响正常业务响应，也不掩盖迁移失败。

触发时机（共享控制器 `createOperationLogCleanup`，使用可注入时钟；同一控制器内并发调用共享进行中的一轮，不重复启动）：

- **Node / Docker**：入口在 `openSqliteDatabase` 完成迁移后创建控制器并启动每日清理调度：立即清理一次，此后每 24 小时一次；定时器调用 `unref()`，不阻止进程退出。每轮清理由自动任务编排（`runRecordedCleanup`）依次执行操作日志清理、通知记录（30 天前）清理和任务日志（30×24 小时前）清理，并写一条「数据清理」任务日志；三步互不影响。读访问触发的兜底清理只清理操作日志，不触发通知记录或任务日志清理，也不写任务日志。进程或容器停止期间不会清理；重启只立即补跑一轮，不按停机时长追补多轮。详见[任务日志与手动触发](task-log.md)。
- **Cloudflare Workers**：`wrangler.jsonc` 内置两条 Cron（每日 UTC 03:00 的 `0 3 * * *` 与每个 UTC 整点的 `0 * * * *`）触发 `scheduled`；无需手动配置，无请求也会运行。`scheduled` 只按白名单执行这两条真实表达式，其余输入（包括缺失、空值、未知表达式及已退役的 `*/5 * * * *`）直接无操作返回，不打开数据库、不触发迁移，也不写任务日志或触发清理、扫描、释放、派发。命中的路径先执行与 `fetch` 共用的迁移就绪检查（首次命中早于任何请求时也会自动迁移）；迁移失败向上抛出交由平台记录，不当作清理失败吞掉。`0 * * * *` 那条只跑通知的到期扫描、释放卡住记录与派发并写通知任务日志，不清理操作日志；`0 3 * * *` 那条依次执行操作日志清理、30 天前通知记录清理和 30×24 小时前任务日志清理并写一条数据清理任务日志（见[通知](notifications.md)与[任务日志](task-log.md)）。两条 Cron 在 UTC 03:00 各自触发，各做各的，不会重复派发通知。
- **读访问兜底**：仅在已认证且成功的操作日志列表 / 详情读取后触发，由控制器按内存时钟限频（同一控制器即同一 Node/Docker 进程或单个 Worker isolate 内至少间隔 1 小时；多个 isolate 各自计时），在响应之外后台执行一轮同样有界的清理；Worker 通过 `executionCtx.waitUntil` 等待后台任务，Node 不阻塞响应。每轮在开始时固定本次事件的数据库适配器，本轮所有批次都使用同一适配器。限频检查只在内存中进行，不为每个请求查库或写库；失败隔离不影响响应。

局限：

- 物理清理只保证在 Node/Docker 进程存活期间按启动与每 24 小时执行，以及 Worker 事件实际触发时执行。Cloudflare Cron 延迟或未触发、容器长期停机或期间无人读取日志时，过期行可能暂时留在库里，但查询仍按窗口过滤；恢复后由后续轮次分批追赶，积压大于单轮上限时需要多轮完成。
- Node 多进程或多个 Worker isolate 之间没有分布式锁；并发删除依靠幂等条件语句安全收尾，由单实例内去重避免重复启动。
- 清理只删除当前数据库中的过期行，不擦除 Cloudflare D1 Time Travel、导出备份或其它数据库副本中的历史数据；SQLite 文件空间也未必在删除后立即收缩。
- 本机已用自动化测试覆盖 Node SQLite、本地 D1（Miniflare）与本地 Worker scheduled 触发；真实 Cloudflare 账号上的 Cron 触发与生产 D1 行为尚未验证。
