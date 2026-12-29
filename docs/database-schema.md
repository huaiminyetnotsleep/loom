# 数据库表设计

数据表由共享迁移（[migrations](../packages/database/migrations)）定义，Node SQLite 与 Cloudflare D1 使用同一套表结构。本文档记录每张表的用途与字段约束；迁移执行策略见[数据库迁移设计](database-migrations.md)。

## domains — 域名

| 字段                 | 类型    | 约束                                              | 说明                                                                                       |
| -------------------- | ------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| id                   | INTEGER | PRIMARY KEY（自增）                               | 主键                                                                                       |
| name                 | TEXT    | NOT NULL UNIQUE，`length(trim(name)) > 0`         | 规范化域名（小写、去空格）；规范化由服务端契约强制                                         |
| expires_on           | TEXT    | NOT NULL，长度必须为 10                           | 到期日期 `YYYY-MM-DD`；格式与真实日期由服务端 Zod 契约校验                                 |
| notes                | TEXT    | 可空                                              | 备注（迁移 0002 追加）                                                                     |
| tags                 | TEXT    | NOT NULL DEFAULT `'[]'`，CHECK `json_valid(tags)` | JSON 字符串数组（迁移 0008 追加）；已有数据升级后为 `[]`                                   |
| registered_on        | TEXT    | 可空，长度必须为 10                               | 注册日期 `YYYY-MM-DD`（迁移 0009 追加）；升级后为 NULL，与到期日的先后关系不校验           |
| registrar_site_id    | INTEGER | 可空，REFERENCES sites(id) ON DELETE SET NULL     | 注册商站点（迁移 0015 追加）；删除被引用的站点时自动置空                                   |
| registrar_account_id | INTEGER | 可空，REFERENCES accounts(id) ON DELETE SET NULL  | 注册商账号（迁移 0016 追加）；删除被引用的账号时自动置空；配对站点被删除时一并清空（见下） |
| dns_site_id          | INTEGER | 可空，REFERENCES sites(id) ON DELETE SET NULL     | DNS 站点（迁移 0017 追加）；删除行为同注册商站点                                           |
| dns_account_id       | INTEGER | 可空，REFERENCES accounts(id) ON DELETE SET NULL  | DNS 账号（迁移 0018 追加）；删除行为同注册商账号                                           |
| is_free              | INTEGER | NOT NULL DEFAULT 0，CHECK `is_free IN (0, 1)`     | 是否免费（迁移 0021 追加）；仓储边界与布尔值互转，升级后旧记录为 0                         |
| purchase_amount      | INTEGER | 可空，CHECK 为空或 0–10,000,000,000               | 购买金额（迁移 0022 追加），最小货币单位整数（68.00 存 6800）                              |
| purchase_currency    | TEXT    | 可空，长度必须为 3                                | 购买币种（迁移 0023 追加）；必须是支持的十种代码之一（见下）                               |
| renewal_amount       | INTEGER | 可空，CHECK 为空或 0–10,000,000,000               | 续费金额（迁移 0024 追加），最小货币单位整数                                               |
| renewal_currency     | TEXT    | 可空，长度必须为 3                                | 续费币种（迁移 0025 追加）；必须是支持的十种代码之一（见下）                               |

设计要点：

- 状态（正常/即将到期/已过期）不入库，由 `expires_on` 与服务端按[系统时区](system-time-zone.md)算出的本次请求日期快照 `today` 实时推导（[packages/contracts/src/domains.ts](../packages/contracts/src/domains.ts)），不使用 UTC 日期或浏览器日期；列表响应带 `today`，同一请求的筛选、总数、状态与倒计时共用它。
- 名称唯一性由数据库 UNIQUE 约束兜底；API 层先查后插并返回 409。
- 标签不建独立表：项目约定所有写入都是单条语句、不依赖事务，JSON 数组列避免了写入标签时的多表联动。入库与筛选前都由服务端契约规范化（去首尾空格、英文转小写、去重保序，单个 ≤ 20 字符、每个域名 ≤ 10 个），因此按标签筛选用 `json_each` 等值比较即可精确且大小写不敏感；`CHECK (json_valid(tags))` 保证列内容始终是合法 JSON，仓储读到非数组时直接报错而非静默降级。
- `registered_on` 与 `notes` 同一约定：创建时缺省或 null 保存为 NULL，编辑时不带表示不改、null 表示清空；真实日期校验由服务端 Zod 契约完成，数据库只约束长度。
- 四个关联列（迁移 0015–0018）：注册商与 DNS 各一对站点、账号，全部选填。服务端搭配规则按组判断：填了站点必须存在、填了账号必须存在且必须先填站点、两组都填时账号须挂了该站点（或账号一个站点都没挂，视为通用账号），不满足返回 400 且不写入。真实外键兜底：往关联列写不存在的编号会被数据库拒绝；预检查与写入之间引用被并发删除时（外键拒绝写入抛错），服务层重新核对四个引用，确实有引用已不在就返回同一明细的 400，否则原样抛出。删除被引用的账号（单条或批量）时 `ON DELETE SET NULL` 只置空对应账号列，站点列保留——「有站点、没账号」是合法状态。删除被引用的站点（单条或批量）时，外键置空站点列，触发器 `domains_clear_deleted_site_accounts`（迁移 0019，`BEFORE DELETE ON sites`）把同一组的账号列一并置空：站点与账号必须成对，只清站点会留下「有账号、没站点」的非法组合，之后这条域名的任何编辑都会被搭配规则以 400 拒绝。两种删除都不影响域名本身；删除域名不影响站点与账号。反过来，账号编辑自己的站点名单时也有同样的守护：触发器 `domains_clear_accounts_on_account_sites_change`（迁移 0020，`AFTER UPDATE OF site_ids ON accounts`）把不再合规的组的账号列一并置空——账号把某站点从名单里去掉后，注册商或 DNS 仍指向该站点的组不再满足搭配规则，之后这条域名的任何编辑都会被 400 拒绝；触发器在账号名单非空且不包含该组站点时清空该组账号列，站点列保留，名单为空视为通用账号、不清，名单值未变化（只改其它字段）不触发。
- 费用字段（迁移 0021–0025）：`is_free` 为是否免费（0/1 存 INTEGER，仓储边界转布尔），四个金额/币种字段为可空的购买与续费价格。金额一律按**最小货币单位整数**存储（如 68.00 存 6800，不用浮点数/REAL）；支持币种固定十种（不开放自定义）：CNY、USD、HKD、EUR、GBP、SGD、AUD、CAD、TWD 各 2 位小数，JPY 为 0 位。币种代码与小数位（供契约校验与前端换算/展示共用）定义在共享契约 `DOMAIN_CURRENCIES` / `DOMAIN_CURRENCY_DECIMALS`（[packages/contracts/src/domains.ts](../packages/contracts/src/domains.ts)），中文名与货币符号属于展示层、不在此处。单字段校验由 Zod 契约完成：金额为 0 到 10,000,000,000 的整数，币种在十种之内，`is_free` 只接受布尔值（编辑时不带表示不改、`null` 按 400 处理）；数据库只做简单约束（`is_free IN (0, 1)`、金额范围、币种长度 3）。跨字段规则在服务层按合并后的**最终状态**判断（新建与更新同一套）：最终免费时，四个金额/币种一律归一为 NULL 再入库与返回（改成免费会清掉原有金额，不管请求带没带金额）；最终付费时，购买与续费各自独立，金额为 NULL 时对应币种归一为 NULL（只给币种会被丢弃），金额有值时币种必须有值且为支持的代码，否则返回 400 且 `details[].path` 指向 `purchase_currency` 或 `renewal_currency`。旧客户端不带这五个字段时：新建按默认值入库（`is_free` 为 0、其余 NULL），更新保持记录原有值不变。
- 列表接口（`GET /api/domains`）支持 `site` 查询参数筛选「注册商或 DNS 是该站点」的域名，可与状态、搜索、标签、排序、分页叠加；每条返回项除四个关联编号外，还带按外键实时 JOIN 出的概要：`registrar_site`/`dns_site`（id 与名称）与 `registrar_account`/`dns_account`（id、identifier 与可空名称），未关联时为 null。`GET /api/domain-sites` 返回至少被一个域名当作注册商或 DNS 的站点及域名数（同一域名把同一站点同时用在两组时只算一条），按站点名称排序（NOCASE，英文不区分大小写）。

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
- `is_active` 只取 0 或 1，新建一律为 1（启用）；搜索同时匹配名称、网址与备注（ASCII 小写折叠后做字面子串匹配），列表固定按名称升序、再按 id 升序分页。
- `favorite_position` 表示常用（收藏）顺序：NULL 为未收藏，有值按值升序、再按 id 升序稳定展示。加入常用用单语句原子更新取 `MAX(favorite_position) + 1` 追加（重复添加不改变原顺序），取消常用置回 NULL（重复取消同样成功）；删除站点时随行清理。整批重排走 `PUT /api/site-favorites/order`：请求携带完整目标顺序 `siteIds` 与发起时的完整原顺序 `expectedSiteIds`，两者必须互为重排（结构问题或借此增删收藏返回 400），预期顺序与服务端当前顺序不一致返回 409；写入由单语句门控保证原子（目标数组绑定 JSON 后用 `json_each` 展开，绑定参数不随条数增长，重排时位置压缩为连续 1..N）。该列是站点行的内部字段，不进入 `SiteRecord`/`SiteDto`，客户端通过 `GET /api/site-favorites` 读取 id 列表。
- 站点列表接口（`GET /api/sites`）的每条返回项带 `account_count`（挂在该站点下的账号数）：由查询子查询用 `json_each` 实时统计、不入库；新建与编辑站点的返回体不带该字段。

## accounts — 账号

| 字段              | 类型    | 约束                                                                                    | 说明                                                                                                |
| ----------------- | ------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| id                | INTEGER | PRIMARY KEY（自增）                                                                     | 主键                                                                                                |
| name              | TEXT    | 可空，`length(name) <= 100`                                                             | 名称；空值一律存 NULL                                                                               |
| identifier        | TEXT    | NOT NULL，`length(trim(identifier)) > 0 AND length(identifier) <= 254`                  | 登录账号；只去首尾空格，保留大小写与前导零                                                          |
| email             | TEXT    | 可空，`length(email) <= 254`                                                            | 邮箱；格式由服务端 Zod 契约校验，空值一律存 NULL                                                    |
| tags              | TEXT    | NOT NULL DEFAULT `'[]'`，CHECK `json_valid(tags) AND json_type(tags) = 'array'`         | JSON 字符串数组；服务端规范化（去空格、折叠英文大小写、去重保序、单个 ≤ 20 字符、每个账号 ≤ 10 个） |
| site_ids          | TEXT    | NOT NULL DEFAULT `'[]'`，CHECK `json_valid(site_ids) AND json_type(site_ids) = 'array'` | 关联站点的 JSON 正整数数组（迁移 0013 追加）；已有数据升级后为 `[]`                                 |
| password_location | TEXT    | 可空，`length(password_location) <= 200`                                                | 密码在密码库中的位置（不接受密码字段）；空值一律存 NULL                                             |
| notes             | TEXT    | 可空，`length(notes) <= 500`                                                            | 备注（保留原始空格与换行）；空值一律存 NULL                                                         |
| is_active         | INTEGER | NOT NULL DEFAULT 1，CHECK `is_active IN (0, 1)`                                         | 启用开关；仓储边界与布尔值互转                                                                      |
| created_at        | TEXT    | NOT NULL                                                                                | ISO 时间戳                                                                                          |
| updated_at        | TEXT    | NOT NULL                                                                                | ISO 时间戳                                                                                          |

设计要点：

- 站点关联与域名的 tags 同一思路，不建关联表：`site_ids` 以 JSON 数组内联存储，避免写入关联时的多表联动。一个账号可挂多个站点，一个站点也可有多个账号。服务端契约校验每项为正的安全整数、去重并保持首次出现顺序、去重后最多 100 个（`ACCOUNT_SITES_MAX`），且编号必须真实存在（不存在返回 400 且不写入）。存在性判断与写入在同一条语句里完成：新建的 `INSERT … SELECT` 与编辑的 `UPDATE` 都带 `NOT EXISTS` 门槛（`json_each` 展开请求的 site_ids，任一编号在写入这一刻不在 sites 表里，整条语句一行都不生效），接口返回同一明细的 400，新建不留账号行、编辑不改账号行——先查后写的预检查只让普通非法输入免于触发写入，正确性不依赖它；否则并发删除站点会在两步之间留下失效编号（读取时被 JOIN 过滤成空引用，且 sites 主键无 AUTOINCREMENT、编号可能被新站点复用后指向不相干站点）。数据库层 CHECK 只约束「合法 JSON 数组」，元素类型由服务层校验，仓储读到损坏结构直接抛错。
- `sites` 上的删除触发器 `accounts_remove_deleted_site`（迁移 0014，仓库第一个触发器）：站点被删除时自动把它从所有账号的 `site_ids` 里去掉，剩余编号保持原有顺序；单条删除与批量删除同样生效，删除账号不影响站点。账号返回体里的 `sites`（id 与名称引用）按 `site_ids` 的顺序实时带出，不入库。
- `site_ids` 被更新时（编辑账号，或上面的删除触发器连带改写），`domains` 上的触发器 `domains_clear_accounts_on_account_sites_change`（迁移 0020）清掉域名上不再挂该站点的「站点 + 账号」组合的账号列，行为细节见 domains 一节。
- 站点的账号名单（「这个站点下有哪些账号」）用 `PUT /api/sites/:id/accounts` 一次请求整份设置，响应带设置后的名单（去重保序的 `accountIds`，顺序与请求一致）。写入是两条按集合条件的单条 UPDATE（先移除后添加，不逐个账号发 UPDATE、不使用事务）：移除语句用 `json_each` 重建数组去掉该站点（与删除触发器同一写法），添加语句用 `json_insert '$[#]'` 追加到末尾（`CAST` 保证存储的是 JSON 整数，不随驱动把 JS 数字绑成 REAL 而变化）；添加语句的 WHERE 与写入同语句带四道门槛：编号在名单里（即账号真实存在）、站点仍存在、站点数小于 `ACCOUNT_SITES_MAX`、尚未挂该站点（重复请求幂等）。请求体校验正整数、去重保序、去重后最多 1000 个（`SITE_ACCOUNTS_MAX_ITEMS`）；名单中的账号必须都存在、且不会因本次添加超过 100 个站点（超限明细指名账号），不满足返回 400 且一行不写。预检查只为给出明确文案，正确性由语句门槛与写入后的回读核对兜底：写入后回读实际名单，与预期不一致（并发改动账号、站点被并发删除）返回 400。两条语句之间失败会留下「已移除未添加」的中间状态（名单比预期短），两条语句都按集合条件幂等，重试同一请求即收敛。
- 按站点筛选用 `json_each` 等值比较（与标签筛选同一写法）；`GET /api/accounts/sites` 实时统计至少挂了一个账号的站点与数量，按站点名称排序（名称列 NOCASE，英文不区分大小写）。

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

## operation_log — 操作日志

| 字段            | 类型    | 约束                                          | 说明                                                                                                                                                                                                                                                                                                                                 |
| --------------- | ------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| id              | INTEGER | PRIMARY KEY（自增）                           | 主键                                                                                                                                                                                                                                                                                                                                 |
| occurred_at     | TEXT    | NOT NULL，长度必须为 24                       | 服务端生成的 ISO UTC 时间戳（迁移 0026）                                                                                                                                                                                                                                                                                             |
| module          | TEXT    | NOT NULL，`auth`/`domains`/`sites`/`accounts` | 模块                                                                                                                                                                                                                                                                                                                                 |
| action          | TEXT    | NOT NULL，封闭枚举                            | `setup`/`login`/`logout`/`create`/`update`/`delete`/`toggle_active`/`batch_delete`/`set_accounts`                                                                                                                                                                                                                                    |
| result          | TEXT    | NOT NULL，`success`/`failure`/`partial`       | 结果；`partial` 仅用于站点账号名单部分完成                                                                                                                                                                                                                                                                                           |
| reason_code     | TEXT    | 可空，封闭枚举                                | 失败/部分完成的固定原因码；成功事件必须为空                                                                                                                                                                                                                                                                                          |
| client_ip       | TEXT    | 可空，长度 2–45                               | 可信来源 IP（IPv4/IPv6），不保存原始 UA                                                                                                                                                                                                                                                                                              |
| device_type     | TEXT    | 可空，封闭枚举                                | `desktop`/`mobile`/`tablet`/`bot`/`other`                                                                                                                                                                                                                                                                                            |
| browser         | TEXT    | 可空，封闭枚举                                | `chrome`/`edge`/`firefox`/`safari`/`opera`/`samsung`/`other`                                                                                                                                                                                                                                                                         |
| browser_version | TEXT    | 可空，长度 1–32                               | 可识别的浏览器版本（数字与点）；有版本时 `browser` 必须非空                                                                                                                                                                                                                                                                          |
| os              | TEXT    | 可空，封闭枚举                                | `windows`/`macos`/`linux`/`ios`/`android`/`chromeos`/`other`                                                                                                                                                                                                                                                                         |
| os_version      | TEXT    | 可空，长度 1–32                               | 可识别的操作系统版本；有版本时 `os` 必须非空                                                                                                                                                                                                                                                                                         |
| object_id       | INTEGER | 可空，正整数且为安全整数                      | 单对象事件的编号                                                                                                                                                                                                                                                                                                                     |
| object_name     | TEXT    | 可空，去空格非空且 ≤ 253                      | 域名/站点当时名称快照；账号只记录编号，此列恒为空                                                                                                                                                                                                                                                                                    |
| changed_fields  | TEXT    | 可空，`json_valid` 且为数组                   | 变更字段名 JSON 数组（只记字段名，不存值）；站点 / 账号仅启停成功时为 `['is_active', 'is_active:enabled']` 或 `['is_active', 'is_active:disabled']` 表示方向，旧形状 `['is_active']` 仍兼容解析                                                                                                                                      |
| targets         | TEXT    | 可空，非空时 `json_valid` 且为数组            | 目标快照 JSON 数组。批量删除为域名/站点 `{type,id,name}`，1–1000 项；站点账号名单为账号 `{type:'account',id,change}`，记录实际增减；账号更新关联站点为 `{type:'site',id,change}`（仅成功且站点集合实际有增删时）。后两类不设 1000 项上限，受 `OPERATION_LOG_TARGETS_MAX_BYTES`（1,000,000 UTF-8 字节）约束；空数组 `[]` 不是合法写入 |

设计要点：

- 不建业务外键：域名、站点、账号被删除后历史仍按当时编号与名称快照可读；日志写入失败不会让已成功的业务失败（写入口不抛错、返回 false）。
- 共享契约 `packages/contracts/src/operation-logs.ts` 与数据库 CHECK 的分工：数据库 CHECK 只做列级结构兜底——封闭枚举的取值、`result` 与 `reason_code` 的空值搭配、`changed_fields`/`targets` 是合法 JSON 数组、编号为正的安全整数、文本长度上限、浏览器/系统版本须有对应类型；跨字段规则全部由写入口的共享契约校验，包括模块与动作矩阵、结果与原因码策略、对象快照按动作必填、`changed_fields` 字段名白名单与启停方向标识的受限位置，以及 `targets` 的类型、编号唯一性、`change` 方向、非空、批量删除 1–1000 项、`accounts:update` 站点增减目标的放置限制和可存储字节上限。数据库 CHECK 不校验这些语义规则，也不拦截 `targets = '[]'`；所有合法写入都经写入口，读取解析使用同一组不变式与字节边界，保证合法写入都能在列表与详情回读。
- 业务日志的归因边界：域名、站点更新按请求读取的更新前记录与本次规范化写入快照计算差异，创建按本次实际插入的规范化数据与插入编号记录（不依赖插入后的整行回读）；账号只比较本请求实际提供的字段，预读失败不阻断业务，更新成功但无法判断差异时只输出固定脱敏告警并不记录事件。更新前后读取与写入不是同一事务，同一字段被并发请求修改时仍存在竞态，日志不承诺与并发交错后的最终行强一致，详见[操作日志](operation-log.md#业务事件域名站点账号已接入)。
- 写入口 `record` 在契约校验失败或存储/时钟异常时只输出一条固定的服务端告警（不含载荷、原始异常或敏感数据）并返回 false，不抛出；后续业务接入不得因为写日志失败改变已成功的业务结果，也不得在接入点重复告警。
- 不保存请求体、原始异常、密码、令牌、Cookie、登录名、邮箱、密码库位置、备注内容或原始 User-Agent。客户端字段由请求级采集器从平台可信适配器与 `User-Agent` 解析：IP 必须是合法 IPv4/IPv6；UA 缺失、畸形、超过 1024 字符或无法识别时设备字段全部为 null，只写入封闭枚举与可识别版本，不读取任意转发头。
- D1 单行 / 字符串上限为 2,000,000 字节；`targets` 的 UTF-8 字节上限取 1,000,000 字节，为同行其它列留出余量。超出边界的名单变化在写入口被拒绝（返回 false 并告警），不截断、不拆成多条事件，也不影响已成功的业务。
- 索引：`idx_operation_log_occurred_at_id (occurred_at DESC, id DESC)` 支持时间窗口与最新优先排序，并供过期清理按时间分批删除（迁移 0027）；`idx_operation_log_module_occurred_at_id (module, occurred_at DESC, id DESC)` 支持按模块筛选（迁移 0028）。
- 过期清理只删除严格早于「30×24 小时前」的 `operation_log` 行（恰在边界保留），每批有界、只访问本表；查询过滤与物理清理相互独立，详见[操作日志](operation-log.md)。
- 查询限制最近 30×24 小时（默认最近 7×24 小时）；列表投影显式排除 `targets` 大字段，只实时计算 `json_array_length(targets)` 作为目标数量，详情再读取完整快照。筛选与排序语义见[操作日志](operation-log.md)。

## app_settings — 应用设置（键值对）

| 字段       | 类型 | 约束                                 | 说明                            |
| ---------- | ---- | ------------------------------------ | ------------------------------- |
| key        | TEXT | PRIMARY KEY，`length(trim(key)) > 0` | 设置键，一行一个键              |
| value      | TEXT | NOT NULL，`json_valid(value)`        | JSON 文本，由调用方序列化与解析 |
| updated_at | TEXT | NOT NULL                             | ISO 时间戳，由调用方传入        |

设计要点：

- 通用键值表（迁移 0029），通知设置（`notifications.settings`）、通知配置的加密密钥（`notifications.config_key`）与系统时区（`system.timezone`）按 key 存取；仓储只读写 JSON 文本，不解释内容。密钥自动生成，以 base64 字符串的 JSON 形式保存；与密文在同一个数据库里，只能防局部泄露，挡不住整个数据库被拿走。
- `system.timezone` 保存规范化后的 IANA 时区名或 `UTC` 的 JSON 字符串，例如 `"Asia/Shanghai"`、`"UTC"`；没有该键时服务层才兼容读取旧通知设置 `notifications.settings` 里的 `tzOffset`（或退回 UTC），保存系统时区只写入本键、不改旧通知设置。本功能没有新增迁移；详见[系统时区](system-time-zone.md#新安装与已有安装)。
- 写入支持覆盖（`ON CONFLICT(key) DO UPDATE`）与「不存在才插入」（`ON CONFLICT(key) DO NOTHING`）；并发实例同时插入同一键时后到者不报错、不覆盖先写入的值。

## notification_channels — 通知渠道

| 字段             | 类型    | 约束                                                         | 说明                                                               |
| ---------------- | ------- | ------------------------------------------------------------ | ------------------------------------------------------------------ |
| id               | INTEGER | PRIMARY KEY（自增）                                          | 主键                                                               |
| type             | TEXT    | NOT NULL，`webhook`/`telegram`/`discord`/`feishu`/`dingtalk` | 渠道类型（封闭枚举）                                               |
| name             | TEXT    | NOT NULL，`length(trim(name)) BETWEEN 1 AND 50`              | 渠道名称；去首尾空格后 1–50 个字符                                 |
| config_encrypted | TEXT    | NOT NULL，`length(config_encrypted) > 0`                     | 加密后的配置文本；仓储只负责存取，不解析内容                       |
| hint             | TEXT    | NOT NULL，`length(hint) > 0`                                 | 给人看的掩码，只含某个凭据最后 4 位（如 `****1234`），不含完整地址 |
| enabled          | INTEGER | NOT NULL DEFAULT 1，`CHECK (enabled IN (0, 1))`              | 启用开关；仓储边界与布尔值互转                                     |
| created_at       | TEXT    | NOT NULL                                                     | ISO 时间戳，由调用方传入                                           |
| updated_at       | TEXT    | NOT NULL                                                     | ISO 时间戳，由调用方传入                                           |

设计要点：

- 迁移 0030；各类型配置的形状与校验在共享契约 `packages/contracts/src/notifications.ts`（`webhook` 地址拒绝字面上的 localhost、回环、链路本地与 `0.0.0.0`，放行私网地址，不做 DNS 解析检查；其余四类校验官方域名、固定路径或 Token / Chat ID 形状）。配置整体用 AES-256-GCM 加密后存 `config_encrypted`（密钥在 `app_settings` 的 `notifications.config_key`，首次加密时自动生成）；返回给前端的对象只带 `hint`，不下发凭据。`hint` 取主凭据最后 4 位并加 `****`，主凭据不超过 8 位时只显示 `****`。
- 渠道数量上限 20（`NOTIFICATION_CHANNEL_LIMIT`）由服务层校验；创建使用带数量的单条 `INSERT … SELECT … WHERE (SELECT COUNT(*) …) < 20` 原子检查，数据库不设行数约束。
- 删除渠道时 `notification_records` 外键 `ON DELETE CASCADE` 连带删除其通知记录；仓储用 `DELETE … RETURNING id` 判断是否实际删除，不依赖两端的 `changes` 口径。
- 更新支持名称、启用状态、加密配置和掩码；带配置即整体替换，不带保留原值。停用渠道前服务层先把该渠道的 `pending` 通知记录批量标为 `cancelled`（作废失败则不改渠道）；已在发送（`sending`）的记录之后若可重试失败，派发器会重新读取渠道启用状态与总开关，因渠道已停用直接标 `failed`、不排重试。

## notification_records — 通知记录

| 字段            | 类型    | 约束                                                                                                 | 说明                                                                                                                                                                         |
| --------------- | ------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| id              | INTEGER | PRIMARY KEY（自增）                                                                                  | 主键                                                                                                                                                                         |
| channel_id      | INTEGER | NOT NULL，REFERENCES notification_channels(id) ON DELETE CASCADE                                     | 所属渠道；删除渠道时连带删除                                                                                                                                                 |
| event_type      | TEXT    | NOT NULL，`domain_expiry_digest`/`operation`                                                         | 事件类型                                                                                                                                                                     |
| event_key       | TEXT    | NOT NULL，`length(trim(event_key)) > 0`                                                              | 事件键；与 channel_id 组合唯一，保证同一事件对同一渠道只发一次（到期提醒为 `expiry:v2:<目标提醒的当地日期>`；旧版 `expiry:<UTC 日期>` 记录保留原样、不迁移也不参与新键判重） |
| payload         | TEXT    | NOT NULL，`json_valid` 且为对象                                                                      | 已拼好的通知内容 `{ title, lines, url? }`，不含凭据；派发时逐条按契约校验                                                                                                    |
| status          | TEXT    | NOT NULL，`pending`/`sending`/`sent`/`failed`/`expired`/`cancelled`                                  | 发送状态（封闭枚举）                                                                                                                                                         |
| attempts        | INTEGER | NOT NULL DEFAULT 0，`CHECK (attempts BETWEEN 0 AND 5)`                                               | 已尝试次数；认领时加 1，上限与 `NOTIFICATION_MAX_ATTEMPTS` 一致（改常量须同时改迁移）                                                                                        |
| next_attempt_at | TEXT    | 可空；`status = 'pending'` 时必须非空                                                                | 下次可认领时间（ISO 时间戳）                                                                                                                                                 |
| last_error      | TEXT    | 可空，封闭枚举 `invalid_config`/`rejected`/`rate_limited`/`timeout`/`network`/`http_error`/`unknown` | 最近一次失败错误码，不保存对方原始响应                                                                                                                                       |
| created_at      | TEXT    | NOT NULL                                                                                             | ISO 时间戳，由调用方传入；按它清理旧记录                                                                                                                                     |
| updated_at      | TEXT    | NOT NULL                                                                                             | ISO 时间戳，由调用方传入                                                                                                                                                     |
| sent_at         | TEXT    | 可空                                                                                                 | 发送成功时间；仅 `sent` 时写入                                                                                                                                               |

设计要点：

- 迁移 0031–0034；通知先以 `pending` 写入，由派发器认领为 `sending` 后发送：成功标 `sent`，临时失败按 `NOTIFICATION_RETRY_DELAYS_MS` 改回 `pending` 并写下次时间，明确拒绝、达到最大尝试次数或下一次重试会落在创建后 24 小时及以后时标 `failed`，满 24 小时（创建时间起算 24 小时及以后）未发出标 `expired`，渠道停用或关闭总开关时相关 `pending` 记录批量作废为 `cancelled`。可重试失败在安排重试前会重新读取渠道启用状态与总开关（设置读取或校验失败按轮次开头同样的固定告警处理，视为无法确认总开关开启）：若渠道此刻已停用、总开关此刻已关闭或设置不可读，不再排重试，直接由 `sending` 标为 `failed` 并保留本次错误码（`last_error`），成功的结果不受影响仍标 `sent`。
- **入队与复活**：`insertMany` 逐条按 `(channel_id, event_key)` 插入，初始为 `pending`、`attempts = 0`、`last_error = NULL`、`sent_at = NULL`。唯一键冲突时，仅当已有记录状态为 `cancelled` 或 `expired` 才复活：重置为 `pending`、`attempts = 0`、清空 `last_error` 与 `sent_at`，并用本次内容覆盖 `event_type`、`payload`、`next_attempt_at`、`created_at`、`updated_at`；已有记录处于 `pending`、`sending`、`sent`、`failed` 时直接跳过，不更新也不报错。返回值是实际插入或复活的行（`RETURNING`），不依赖 `changes`。
- **判断某个事件是否已提醒**：`existsByEvent(event_type, event_key)` 只检查是否存在状态属于 `pending`、`sending`、`sent`、`failed` 的记录（不限渠道）；`cancelled` 与 `expired` 不算有效记录，到期扫描会重新生成并通过上面的复活逻辑把这些旧记录改回 `pending`。到期扫描用 `expiry:v2:<目标提醒的当地日期>`（按系统时区解析目标提醒时刻的当地日历日）作为事件键；只要任意渠道在这个事件键上存在一条有效记录，就视为该目标当地日期已提醒，扫描整体跳过。旧版 `expiry:<UTC 日期>` 行与新键互不匹配，不会被新扫描修改或阻挡。
- 认领是带条件 `UPDATE … RETURNING` 的单条语句（`status = 'pending'`、`next_attempt_at <= 当前时间`、`attempts < 5`）并把 `attempts` 加 1；D1 没有跨语句事务，单句条件更新保证两个调用方同时认领同一条时只有一个成功。认领不清空 `next_attempt_at`，各状态变更也不强制清空该列。
- **卡住与次数用尽的记录**：`releaseStuck(now)` 用单条 `UPDATE … RETURNING` 处理两类行——`status = 'sending'` 且 `updated_at` 早于 `now − NOTIFICATION_STUCK_MS`（5 分钟）的记录：`attempts < 5` 时释放回 `pending` 并把 `next_attempt_at` 置为当前时间（`attempts` 与 `last_error` 保留），`attempts >= 5` 时直接标 `failed` 并写 `last_error = 'unknown'`；以及 `status = 'pending'` 且 `attempts >= 5` 的遗留记录，同样标 `failed`（`unknown`）。只由每小时 UTC 整点的定时任务在派发前调用。
- **取到期记录**：`listDue(now, limit)` 只返回 `status = 'pending'`、`attempts < 5`、`next_attempt_at <= now` 且所属渠道仍启用（`enabled = 1`）的记录，按 `next_attempt_at`、`id` 升序取最多 `limit` 条；停用渠道的记录、次数已用尽的记录以及 `sending` / `sent` / `failed` / `expired` / `cancelled` 的记录都不会被取出。`payload` 以原始文本返回，由派发器逐条按契约校验。
- **清理**：`deleteOldBefore(cutoff, limit)` 删除 `created_at` 严格早于截止时间的记录，按 `created_at`、`id` 升序最多删 `limit` 条（调用方传入 30 天前与 10,000），用 `RETURNING id` 统计真实删除数；单次未清完的积压由后续清理轮次继续删。`latestPerChannel()` 为每个有记录的渠道按 `created_at DESC, id DESC` 取最新一条的概要列（不读取或解析 `payload`），用作列表与新建/更新渠道响应的「最近发送」；没有记录的渠道不会返回，界面显示「还没发送过」。
- 索引：`idx_notification_records_channel_event (channel_id, event_key)` 唯一索引（迁移 0032）保证同渠道同事件只发一次（到期提醒的同一个目标当地日期在同一渠道只有一条；旧的 `expiry:<UTC 日期>` 键是另一事件键），并支持按渠道查找；`idx_notification_records_due (status, next_attempt_at, id)`（迁移 0033）支持找出到期待发送记录并稳定排序；`idx_notification_records_created_at (created_at, id)`（迁移 0034）支持按创建时间升序分批清理旧记录。
- 状态流转带条件：`markSent`、`markFailed`、`scheduleRetry` 只对 `status = 'sending'` 且 `attempts` 等于本次尝试序号的记录生效（旧尝试迟到的结果不会改写已被重新认领的记录）；`markExpired` 只对 `pending` 状态的记录生效；未命中时返回未修改。可重试失败只有在重新确认渠道仍启用且总开关仍开启时才调用 `scheduleRetry`，否则调用 `markFailed`（`sending` → `failed`）并写入本次错误码。
- 时间戳统一以 `toISOString()` 格式存储；所有表示时刻的仓储参数（`now`、`next_attempt_at`、截止时间等）在仓储入口先归一化为该格式，再写入或用于比较；格式无效、日期或时间的值非法（例如 2 月 30 日、24:00）、归一化后的 UTC 年份超出 0000–9999 或者无法解析时抛出 `RangeError`，非字符串同样抛出 `RangeError`。可接受的写法为：大写 `T`；时区为 `Z`、小写 `z` 或 `±HH:MM`（小时和分钟合法，范围不超过 ±23:59）；小数秒可写 1 到 3 位。
- 时间一律由调用方通过参数传入（仓储不读当前时间），归一化后的 ISO UTC 文本按字典序比较；`payload` 写入时 JSON 序列化，派发时逐条按共享契约 `notificationContentSchema` 校验，单条损坏只把该条记为永久失败（`unknown`），不影响同批其他记录；渠道列表及新建/更新渠道响应的「最近发送」只读取状态、错误码与时间等概要列，不解析 `payload`。

## task_log — 任务日志

任务日志表（迁移 0035）记录自动通知任务、每日清理任务和手动触发通知的执行过程。只保存脱敏后的任务元数据、受限枚举、计数与结构化摘要，不保存通知正文、域名名称、渠道名称、渠道地址或凭据；没有外键。

| 字段           | 类型    | 约束                                                              | 说明                                                                                                                                                                                                                                                                          |
| -------------- | ------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| id             | INTEGER | PRIMARY KEY（自增）                                               | 主键                                                                                                                                                                                                                                                                          |
| task_type      | TEXT    | NOT NULL，CHECK 限四种                                            | `notification_tick` 通知任务、`cleanup` 数据清理、`manual_notification_test` 测试通知、`manual_domain_expiry_reminder` 域名到期提醒                                                                                                                                           |
| trigger_source | TEXT    | NOT NULL，CHECK 限三种                                            | `schedule` 定时、`startup` 服务启动、`manual` 手动；与任务类型由组合 CHECK 约束：通知任务只能 `schedule`，清理只能 `schedule`/`startup`，两种手动任务只能 `manual`                                                                                                            |
| runtime        | TEXT    | NOT NULL，CHECK `node`/`worker`                                   | 实际处理进程的运行环境                                                                                                                                                                                                                                                        |
| result         | TEXT    | NOT NULL，CHECK 限六种存储值                                      | `running`、`success`、`no_work`、`skipped`、`partial`、`failed`；读取时的 `unknown` 不写入数据库，见下                                                                                                                                                                        |
| error_code     | TEXT    | 可空，CHECK 限 12 种错误码                                        | `invalid_config`、`rejected`、`rate_limited`、`timeout`、`network`、`http_error`、`unknown`、`settings_corrupted`、`settings_unavailable`、`timezone_corrupted`、`timezone_unavailable`、`storage_error`；`failed` 必须有值，`partial` 可空，其余终态必须为空，`running` 为空 |
| request_id     | TEXT    | 可空，CHECK 空或长度 8–128                                        | 手动任务的独立请求 ID；手动任务必填且非手动任务必须为空；唯一索引 `idx_task_log_request_id` 保证同时只存在一行，用于占位去重与按请求 ID 查回，不对外返回                                                                                                                      |
| request_intent | TEXT    | 可空，CHECK 空或长度 43，且非空时必须 `trigger_source = 'manual'` | 手动占位时写入的内部不可逆意图标记（任务类型、渠道集合与确认令牌的 SHA-256 摘要），只供服务端比较重放/冲突，绝不进入接口响应或列表                                                                                                                                            |
| planned_at     | TEXT    | 可空，CHECK 空或长度 24                                           | 计划的名义 UTC 时刻；通知任务为目标 UTC 整点、Worker 清理为事件计划时刻、Node 定时清理为排定时刻；启动清理与手动任务为空                                                                                                                                                      |
| started_at     | TEXT    | NOT NULL，CHECK 长度 24                                           | 实际开始时刻，ISO UTC 文本；列表排序、窗口筛选和清理都按它计算                                                                                                                                                                                                                |
| finished_at    | TEXT    | 可空，CHECK 空或长度 24                                           | 实际结算时刻；`running` 必须为空，其余终态必须有值                                                                                                                                                                                                                            |
| duration_ms    | INTEGER | 可空，CHECK 空或 0–9007199254740991                               | 实际耗时毫秒；`running` 为空，终态必须有值；可能超过 1 小时（迟到结算）                                                                                                                                                                                                       |
| steps          | TEXT    | 可空，CHECK 空或合法 JSON 数组                                    | 自动任务（通知任务/清理）的受限步骤数组，可空；最多 8 项、步骤名不重复且按任务类型限定。`running`、手动任务为空；数据库不保证所有终态自动任务都有步骤，成功的自动任务由契约要求记录步骤，异常兜底失败时可能为空；读取时按契约严格解析，损坏按存储异常处理                     |
| channels       | TEXT    | 可空，CHECK 空或合法 JSON 数组                                    | 手动任务的受限渠道结果数组（渠道编号不重复、类型、已发送/发送失败与受限错误码），最多 20 项；`running`、自动任务为空；读取时严格解析，损坏按存储异常处理                                                                                                                      |
| summary        | TEXT    | 可空，CHECK 空或合法 JSON 对象                                    | 服务端从同一份已校验终态生成的固定字段结构化摘要（计数、跳过原因、目标当地日期、清理完成标记等）；`running` 为空，终态必须有值；列表和详情都只返回它，不接收外部独立摘要字段                                                                                                  |

- **形状约束**：组合 CHECK 保证 `running` 行没有结束时间、耗时、错误码、步骤、渠道和摘要；终态行必须有结束时间、耗时和摘要。`failed` 必须带 `error_code`；`partial` 可以不带；`success`、`no_work`、`skipped` 不允许带 `error_code`。`steps` 只允许自动任务，`channels` 只允许手动任务。手动任务必须有 `request_id`，非手动任务不能有。
- **读取时推导 `unknown`**：仍为 `running` 且 `started_at` 早于「当前时刻 − 1 小时」的记录，在列表、详情和按请求 ID 查回时对外显示为 `unknown`（结果未知），数据库中的 `result` 仍是 `running`，不写回、不创建新任务；之后真实结算仍可更新该行（完成条件只要求 `result = 'running'` 且任务类型一致），届时显示最终结果。
- **摘要与步骤**：`summary` 由服务端 `buildTaskLogOutcomeSummary` 从终态输入生成：通知任务聚合到期扫描、卡住恢复与派发的计数和目标日期；清理聚合各步骤删除数、批次数与是否全部确认清完；手动任务记录渠道成功/失败计数与（到期提醒的）目标日期、命中数。步骤只含名称、结果、受限错误码/跳过原因和固定统计字段；渠道结果只含渠道编号、类型、状态和受限错误码。读取时严格校验，不静默返回部分或损坏数据。
- **时间、排序与窗口**：`started_at`、`finished_at`、`planned_at` 使用规范 ISO UTC 文本（24 字符）；列表按 `started_at DESC, id DESC` 排序，时间窗口按 `started_at` 范围过滤（含两端），读取不晚于当前时刻的记录。`tzOffset` 不入库。
- **保留与清理**：每轮清理在开始时取一次实际时钟，固定截止时间 `cutoff = now − 30×24 小时`，只删除 `started_at < cutoff` 的行（严格早于，恰在边界保留），用单条带 `RETURNING id` 的语句按 `started_at ASC, id ASC` 每批最多 500 行删除，每轮最多 20 批（10,000 行）；未清完留给下一轮。清理只访问 `task_log`，不触碰其它表，也不创建新任务记录（本轮清理自身的任务日志在本轮开始前已写入，开始时间晚于截止时间，不会被删）。`request_id` 唯一约束只在对应行仍存在时生效；行被物理清理后旧请求 ID 不再被拦截，查询接口则始终只返回最近 30×24 小时内的记录。
- **索引**：`idx_task_log_started_at_id (started_at DESC, id DESC)`（迁移 0036）支持时间窗口、最新优先列表与清理按开始时间扫描；`idx_task_log_task_type_started_at_id (task_type, started_at DESC, id DESC)`（迁移 0037）支持按任务类型筛选；`idx_task_log_request_id (request_id)` 唯一索引（迁移 0038）支持手动请求占位与按请求 ID 查回（SQLite 与 D1 的唯一索引允许多个 NULL，自动任务与旧记录不受影响）。
- 迁移 0035–0038；仓储在 [packages/database/src/task-logs.ts](../packages/database/src/task-logs.ts)，业务与展示规则见[任务日志与手动触发](task-log.md)。

## loom_migrations / d1_migrations — 迁移历史

- `loom_migrations`：Node 侧执行器使用（`name` + SHA-256 `checksum`），由 [node-migrations.ts](../packages/database/src/node-migrations.ts) 创建。
- `d1_migrations`：Wrangler 对 D1 执行迁移时使用，结构与 Node 侧不同，两者**不共享历史**。

## 跨平台差异提醒

- 两侧表结构来自同一组迁移文件，但 D1 与 SQLite 的事务语义不同：D1 依赖 `batch` 的原子性，Node 用显式事务，不能假设等价（实测结论见[数据库兼容性验证](database-validation.md)）。
- D1 的 `meta.changes` 会把触发器与外键连带改动的行计入（实测：删除被账号引用的站点时，`accounts_remove_deleted_site` 触发器连带更新账号的 `site_ids`，D1 报的 changes 含这些连带行，Node 不含）。删除语句不能按 changes 判断业务结果，须用 `DELETE … RETURNING` 取回真实删除的行来计数（如 `sites.deleteBatch`）。
- 生产驱动尚未确定；`better-sqlite3` 未验证，当前 Node 使用内置 `node:sqlite`。
