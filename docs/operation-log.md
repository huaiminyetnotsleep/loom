# 操作日志（基础设施与只读查询）

本阶段只实现操作日志的数据库表、共享写入契约、服务端安全写入口与受保护的只读查询 API；认证/业务写入点的接入、设备与 IP 采集、定时清理和前端界面由后续任务完成。当前业务路由不会自动产生日志。

## 存储与安全边界

- 表与索引见[数据库表设计](database-schema.md#operation_log--操作日志)；迁移 `0026`–`0028` 单文件单语句，Worker 迁移清单由生成脚本维护。
- 不建业务外键：域名、站点、账号删除后，日志仍按当时的对象编号与名称快照可读。
- 封闭集合：`module`（auth / domains / sites / accounts）、`action`、`result`（success / failure / partial）、固定 `reason_code`、设备类型 / 浏览器 / 操作系统枚举。未知值一律拒绝。
- 只记录已知变更字段名（`changed_fields`），不记录字段值；不记录请求体、原始异常、密码、令牌、Cookie、登录名、邮箱、密码库位置、备注内容或原始 User-Agent。
- 目标快照：单对象事件用 `object_id` 与 `object_name`（账号只有编号，`object_name` 恒为 null；认证事件没有对象）。批量删除与站点账号名单用 `targets` 数组：域名/站点目标为 `{ type, id, name }`（域名名称须符合规范化域名格式，站点名称为去首尾空格后 1–50 字符），账号目标为 `{ type: 'account', id, change: 'added' | 'removed' }`。`targets` 只要出现就必须是非空数组（`[]` 一律拒绝），因此任何合法写入都能在列表与详情回读。
- 客户端信息全部可空：`client_ip`（可信 IPv4/IPv6）、`device_type`、`browser`、`browser_version`、`os`、`os_version`。版本只接受 1–4 段数字（如 `131.0.6778.86`），无法识别时为 null；没有浏览器/系统类型时不能带对应版本。原始 UA 没有存储列。

## 写入约定（后续业务接入使用）

- 共享契约在 `@loom/contracts/operation-logs`：`operationLogEventSchema` 校验封闭类型、动作与结果/原因码矩阵、对象与目标规则、字段名白名单。可用 `emptyOperationLogClient()` 作为尚未采集客户端信息时的全空占位。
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
