# 数据库表设计

数据表由共享迁移（[migrations](../packages/database/migrations)）定义，Node SQLite 与 Cloudflare D1 使用同一套表结构。本文档记录每张表的用途与字段约束；迁移执行策略见[数据库迁移设计](database-migrations.md)。

## domains — 域名

| 字段          | 类型    | 约束                                              | 说明                                                                             |
| ------------- | ------- | ------------------------------------------------- | -------------------------------------------------------------------------------- |
| id            | INTEGER | PRIMARY KEY（自增）                               | 主键                                                                             |
| name          | TEXT    | NOT NULL UNIQUE，`length(trim(name)) > 0`         | 规范化域名（小写、去空格）；规范化由服务端契约强制                               |
| expires_on    | TEXT    | NOT NULL，长度必须为 10                           | 到期日期 `YYYY-MM-DD`；格式与真实日期由服务端 Zod 契约校验                       |
| notes         | TEXT    | 可空                                              | 备注（迁移 0002 追加）                                                           |
| tags          | TEXT    | NOT NULL DEFAULT `'[]'`，CHECK `json_valid(tags)` | JSON 字符串数组（迁移 0008 追加）；已有数据升级后为 `[]`                         |
| registered_on | TEXT    | 可空，长度必须为 10                               | 注册日期 `YYYY-MM-DD`（迁移 0009 追加）；升级后为 NULL，与到期日的先后关系不校验 |

设计要点：

- 状态（正常/即将到期/已过期）不入库，始终由 `expires_on` 与服务器当前 UTC 日期实时推导（[packages/contracts/src/domains.ts](../packages/contracts/src/domains.ts)）。
- 名称唯一性由数据库 UNIQUE 约束兜底；API 层先查后插并返回 409。
- 标签不建独立表：项目约定所有写入都是单条语句、不依赖事务，JSON 数组列避免了写入标签时的多表联动。入库与筛选前都由服务端契约规范化（去首尾空格、英文转小写、去重保序，单个 ≤ 20 字符、每个域名 ≤ 10 个），因此按标签筛选用 `json_each` 等值比较即可精确且大小写不敏感；`CHECK (json_valid(tags))` 保证列内容始终是合法 JSON，仓储读到非数组时直接报错而非静默降级。
- `registered_on` 与 `notes` 同一约定：创建时缺省或 null 保存为 NULL，编辑时不带表示不改、null 表示清空；真实日期校验由服务端 Zod 契约完成，数据库只约束长度。

## sites — 站点

| 字段              | 类型    | 约束                                                     | 说明                                                            |
| ----------------- | ------- | -------------------------------------------------------- | --------------------------------------------------------------- |
| id                | INTEGER | PRIMARY KEY（自增）                                      | 主键                                                            |
| name              | TEXT    | NOT NULL UNIQUE COLLATE NOCASE，`length(trim(name)) > 0` | 站点名称；唯一性对 ASCII 不区分大小写                           |
| url               | TEXT    | NOT NULL，`length(trim(url)) > 0`                        | 网站地址；格式由服务端 Zod 契约校验                             |
| category          | TEXT    | 可空                                                     | 分类；空值一律存 NULL                                           |
| icon_url          | TEXT    | 可空                                                     | 图标地址；空值一律存 NULL                                       |
| notes             | TEXT    | 可空                                                     | 备注；空值一律存 NULL                                           |
| is_active         | INTEGER | NOT NULL DEFAULT 1，CHECK `is_active IN (0, 1)`          | 启用开关；仓储边界与布尔值互转                                  |
| favorite_position | INTEGER | 可空                                                     | 常用顺序（迁移 0012 追加）；NULL 表示未收藏，有值即按值升序展示 |

设计要点：

- 名称唯一性由列上的 `COLLATE NOCASE` 兜底（只折叠 ASCII 字母，与标签的口径一致）；API 层先查后插并返回 409，且名称比较同样大小写不敏感。
- `url` 必填：`http://` 或 `https://` 开头（协议名不区分大小写）、能被 URL 解析器解析且主机名非空；不限制主机名格式，localhost、内网 IP、短主机名与中文域名等自托管地址都能保存，保存值保持输入原样（只去首尾空格）。`category`、`icon_url`、`notes` 可空，创建时空字符串与 null 一律保存为 NULL，编辑时不带表示不改、null 表示清空（`url` 不接受 null）。
- `is_active` 只取 0 或 1，新建一律为 1（启用）；搜索同时匹配名称、网址与备注（`LOWER(...) LIKE`），列表固定按名称升序、再按 id 升序分页。
- `favorite_position` 表示常用（收藏）顺序：NULL 为未收藏，有值按值升序、再按 id 升序稳定展示。加入常用用单语句原子更新取 `MAX(favorite_position) + 1` 追加（重复添加不改变原顺序），取消常用置回 NULL（重复取消同样成功）；删除站点时随行清理。整批重排走 `PUT /api/site-favorites/order`：请求携带完整目标顺序 `siteIds` 与发起时的完整原顺序 `expectedSiteIds`，两者必须互为重排（结构问题或借此增删收藏返回 400），预期顺序与服务端当前顺序不一致返回 409；写入由单语句门控保证原子（目标数组绑定 JSON 后用 `json_each` 展开，绑定参数不随条数增长，重排时位置压缩为连续 1..N）。该列是站点行的内部字段，不进入 `SiteRecord`/`SiteDto`，客户端通过 `GET /api/site-favorites` 读取 id 列表。

## app_user — 管理员凭据（单行）

| 字段                | 类型         | 约束                        | 说明                                       |
| ------------------- | ------------ | --------------------------- | ------------------------------------------ |
| id                  | INTEGER      | PRIMARY KEY，CHECK `id = 1` | 固定单行，强制单用户                       |
| password_salt       | TEXT         | NOT NULL                    | PBKDF2 盐（十六进制，16 字节）             |
| password_hash       | TEXT         | NOT NULL                    | PBKDF2-SHA256 派生哈希（256 位，十六进制） |
| password_iterations | TEXT→INTEGER | NOT NULL                    | 迭代次数（当前 310,000）                   |
| created_at          | TEXT         | NOT NULL                    | ISO 时间戳                                 |

不存储明文密码；登录时用相同盐与迭代次数重新派生并恒定时间比较。

## auth_session — 会话

| 字段       | 类型 | 约束        | 说明                                                                      |
| ---------- | ---- | ----------- | ------------------------------------------------------------------------- |
| token_hash | TEXT | PRIMARY KEY | 会话令牌的 SHA-256 哈希；令牌原文（32 字节随机数）只在 HttpOnly Cookie 中 |
| expires_at | TEXT | NOT NULL    | ISO 时间戳；新会话有效期为 8 小时                                         |

会话校验只查询未过期记录；成功登录时清理已过期行。如果长期没有成功登录，过期记录会暂时保留，但不能用于认证。

## login_rate_limit — 登录尝试限速

按可信来源键保存固定窗口内的尝试次数与窗口起点。验证密码前通过单条原子 SQL 预留额度，成功和失败的尝试都计数；窗口为 15 分钟、每来源 5 次。Node 直连使用连接地址，Worker 使用 Cloudflare 覆盖的 `CF-Connecting-IP`；无法识别可信来源时使用共享保守桶（例如本地 `wrangler dev` 或未配置可信代理的反向代理），此时不同客户端无法保证互不影响。旧的单行 `login_attempt` 表已由迁移 `0007` 删除。

## loom_migrations / d1_migrations — 迁移历史

- `loom_migrations`：Node 侧执行器使用（`name` + SHA-256 `checksum`），由 [node-migrations.ts](../packages/database/src/node-migrations.ts) 创建。
- `d1_migrations`：Wrangler 对 D1 执行迁移时使用，结构与 Node 侧不同，两者**不共享历史**。

## 跨平台差异提醒

- 两侧表结构来自同一组迁移文件，但 D1 与 SQLite 的事务语义不同：D1 依赖 `batch` 的原子性，Node 用显式事务，不能假设等价（实测结论见[数据库兼容性验证](database-validation.md)）。
- 生产驱动尚未确定；`better-sqlite3` 未验证，当前 Node 使用内置 `node:sqlite`。
