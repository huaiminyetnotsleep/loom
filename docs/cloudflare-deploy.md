# Cloudflare 部署

本文面向想把 Loom 部署到自己 Cloudflare 账号的用户。整个过程只用到 Cloudflare 免费额度内的资源：1 个 Worker 和 1 个 D1 数据库（个人自用规模足够，具体限额以 Cloudflare 官方文档为准）。

> 说明：本文的一键部署与命令行部署两条路径均已在真实 Cloudflare 账号上完整实测通过（2026-12-09，实测记录见[部署验证](deployment-validation.md)）。实际页面和步骤可能与本文略有出入，以控制台为准。

部署后的效果：Cloudflare 分配的 `*.workers.dev` 网址（或你自己的域名）直接打开 Loom，数据存在 D1 数据库里。

## 方式一：一键部署（推荐）

1. 点击 [README](../README.md#cloudflare推荐) 顶部的 Deploy to Cloudflare 按钮，用 GitHub 账号登录并授权。
2. Cloudflare 会把仓库复制到你的 GitHub 账号（拥有推送权限的副本，不是 fork），并进入部署配置页。
3. 配置页会提示填写初始化令牌 `LOOM_SETUP_TOKEN`：
   - 生成一条：`openssl rand -hex 32`（输出至少 32 个字符）。
   - 它只用于首次设置管理员密码，设置完成后即失效。
   - 注意：部署页填入的令牌会以**普通变量**（而非 Secret）落到 Worker 上，在控制台里明文可见。管理员密码设置完成后它不再被读取，建议随后删除该变量或改为 Secret 类型（见[变量与密钥](#变量与密钥)）。
   - 如果部署页没有该项，先继续部署，稍后按[下文](#如果部署时没填令牌)补上。
4. 构建与部署命令会自动预填，直接采用即可，无需手动输入。部署命令就是 Cloudflare 官方默认的 `npx wrangler deploy`：**这一步自动创建名为 `loom` 的 Worker 与 D1 数据库**；数据库表结构不用你操心——应用在首次请求或定时触发时自动执行全部迁移。
5. 选择 Save and Deploy。构建完成后会给出 `*.workers.dev` 网址。
6. 打开该网址，填入刚才的初始化令牌，设置管理员密码（至少 12 个字符），即可开始使用。

数据库迁移随应用版本一起打包：每次部署后，Worker 在首次请求或定时触发时自动把未执行的迁移建到数据库里，毫秒级完成；没有独立的迁移命令，也不存在"代码已上线、表还没建"的窗口。

以上流程已由真实账号完整验证（2026-12-09，用新账号从点按钮到设密码登录走通，含 monorepo 根目录配置）：部署页确实出现令牌填写栏，Worker 与数据库名可自定义（默认 loom），构建与部署命令自动预填可用。

### 如果部署时没填令牌

未配置令牌时，首次初始化会被拒绝（提示"服务端未配置初始化令牌"）。补救方式：在 Cloudflare 控制台打开该 Worker → Settings → Variables and Secrets → 添加 **Secret** 类型的变量 `LOOM_SETUP_TOKEN`，然后重新触发一次部署（Deployments 页面重新执行或推送任意提交）。此路径尚未实测，入口名称以控制台为准。

初始化完成后，令牌即失效，可以删除这个变量。

## 自定义域名

1. 你的域名需要先接入 Cloudflare（NS 托管到 Cloudflare）。
2. 控制台打开该 Worker → Settings → Domains & Routes → Add Custom Domain，填入子域名（如 `loom.example.com`）并确认，Cloudflare 会自动配置路由与 HTTPS 证书。

会话 Cookie 的安全标志按请求协议自动判断，HTTPS 下自动启用，无需配置。

## 定时任务与清理

`wrangler.jsonc` 内置了两条 Cron，触发 Worker 的 `scheduled` 处理，随部署自动生效，无需在控制台或环境变量里额外配置：

| Cron 表达式 | 频率           | 执行内容                                                                                                                                |
| ----------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `0 3 * * *` | 每天 UTC 03:00 | 操作日志过期清理、30 天前通知记录清理与 30×24 小时前任务日志清理，并写一条数据清理任务日志                                              |
| `0 * * * *` | 每个 UTC 整点  | 通知的到期扫描、释放卡住的记录、派发最多 20 条待发送通知，并写一条通知任务日志（详见[通知](notifications.md)与[任务日志](task-log.md)） |

- **更新已有部署要重新部署，代码和 Cron 需一起更新**：Cron 配置跟着 Worker 代码一起部署。用 `wrangler deploy`（仓库根目录下 `pnpm exec wrangler deploy`）或 Deploy 按钮重新部署时，新代码和两条 Cron（包括把旧版的 `*/5 * * * *` 更新为 `0 * * * *`）同步生效。**已经部署过的实例不重新部署就仍是旧版本，Cron 也不会自动更新**，不保证旧环境已经更新；只改控制台变量同样不会更新 Cron。部署切换或传播期间，如果旧表达式 `*/5 * * * *` 仍触发到已经运行新代码的实例，会被白名单当作无操作直接忽略，不写任务日志，也不会扫描、派发、释放卡住记录或清理。用 GitHub 副本或 Workers Builds 的实例，推送新版本预计也会带上，但这条链路还没有实测过，稳妥的做法是重新执行一次部署。
- **`scheduled` 只认两条白名单表达式**：`0 3 * * *` 只做每日清理，`0 * * * *` 只做通知的到期扫描、释放与派发；其余输入（缺失、空值、未知表达式以及已退役的 `*/5 * * * *`）一律无操作，在打开数据库、触发迁移或登记后台任务之前直接返回，不写任务日志，也不会触发任何清理、扫描、释放或派发。
- UTC 03:00 两条 Cron 会分别触发 `scheduled`：`0 3 * * *` 只做每日清理，`0 * * * *` 只做到期扫描、释放与派发，互不重复派发；两者各自写一条任务日志。
- 首次命中的 Cron 若早于任何页面请求，也会先走与请求相同的迁移就绪检查，再执行清理或通知任务；迁移失败向上抛出由平台记录，不当作清理失败吞掉。未命中的表达式不会提前触发迁移。
- 操作日志查询只返回最近 30×24 小时内的记录（默认 7×24 小时）；更早的记录从查询窗口划出时起就立即不可见，不依赖物理删除是否已经完成。
- 操作日志每轮清理只删除严格早于「本轮开始时刻 − 30×24 小时」的行（恰在边界保留），按时间索引分批：每批最多 500 行、每轮最多 20 批（10,000 行）。已认证且成功读取操作日志接口时，如果同一 Worker isolate 内距上次清理已至少间隔 1 小时，还会在响应之外通过 `waitUntil` 触发一轮同样有界的兜底清理，不阻塞正常请求；限频按 isolate 各自计时。读访问兜底只清理操作日志，不清理通知记录或任务日志，也不写任务日志。
- 通知记录每日清理一次，删除创建时间严格早于 30 天前的记录，每轮最多 10,000 条；失败输出固定告警「通知记录过期清理失败，稍后重试」并返回，不影响操作日志或任务日志清理。
- 任务日志每日清理一次，删除开始时间严格早于「本轮开始时刻 − 30×24 小时」的行（恰在边界保留），每批 500 行、每轮最多 20 批（10,000 行）；达到上限或异常时该步骤记为未完成/失败，积压留给下一轮，本轮清理自己的日志不会被删。失败输出固定告警「task_log 过期清理失败，稍后重试」。任务日志查询立即按最近 30×24 小时过滤，不依赖物理清理是否完成；读取任务日志不触发清理。规则见[任务日志与手动触发](task-log.md)。
- 物理删除时机受 Cron 实际触发影响：Cron 延迟、失败、进程停机或期间无人读取日志时，过期行可能暂时留在库里，但查询仍按窗口过滤；后续轮次会分批追赶积压，积压较大时需要多轮完成。清理只删除当前数据库中的过期行，不擦除 D1 Time Travel、导出备份或其它副本中的历史数据。
- 操作日志清理失败会在 Worker 日志输出固定告警「operation_log 过期清理失败，稍后重试」（不含日志内容或原始异常），不影响正常业务结果，也不会吞掉迁移失败。
- 本地 `wrangler dev` 默认不自动按点触发这两条 Cron；本机自动化测试通过 Miniflare 的本地 scheduled 触发入口验证了无请求时先迁移再清理、失败告警与恢复，每日清理与每小时扫描各司其职不重复派发，非白名单表达式（缺失、空值、未知、旧 `*/5 * * * *`）无操作且不迁移也不写任务日志、不改动哨兵数据，以及 `0 * * * *` 这条 Cron 能完成到期扫描并真正把通知发出去（对外请求由本地出站记录器截获）；任务日志相关的清理与记录边界另见[任务日志与手动触发](task-log.md)。**真实 Cloudflare 账号上的 Cron 自动触发尚未验证**，详见[部署验证](deployment-validation.md)。
- 上述固定周期、Cron 的 UTC 触发时间和 30×24 小时等时长都不受系统时区影响；只有到期提醒的 `HH:mm`、操作日志与任务日志 `today` 的自然日边界、手动今日提醒的目标日期等按[系统时区](system-time-zone.md)解释。提醒时间页面提供整点下拉，旧库分钟值和接口的完整 `HH:mm` 兼容见[通知](notifications.md)。

## 系统时区

系统时区在页面侧栏「系统 → 系统设置」中设置，保存在 D1 的 `app_settings` 表（键 `system.timezone`），保存后下一次请求或扫描即生效，**不需要重新部署、设置 Cloudflare 环境变量或修改 Worker/账号的时区配置，也不需要新增数据库迁移**。时区规则来自 Workers 运行时内置的 `Intl` 时区数据库，不依赖宿主时区。

- 新安装首次初始化时，前端会尝试把当前浏览器时区随初始化请求提交一次；缺失、非法或写入失败时按 UTC 或旧库规则回退，不阻塞初始化。
- 已有安装升级后先沿用旧通知设置里的 `tzOffset`（固定偏移，含 0）或 UTC，不改写历史数据和时间戳；在系统设置重新选择地区时区或 UTC 并保存后，才以 `system.timezone` 为准。
- 运行时 `Intl` 的时区数据版本可能随 Workers 运行时变化，与本地 Node 的版本不保证完全一致。详见[系统时区](system-time-zone.md)与[部署验证](deployment-validation.md)。

## 备份与恢复

D1 内置 Time Travel（始终开启，不额外收费），可以把数据库恢复到过去的某个时间点：

- 免费版可恢复 **7 天内**、付费版可恢复 **30 天内**的任意时点。
- 恢复会**覆盖**数据库当前内容并取消进行中的查询；恢复操作本身会返回一个"撤销用"的时间点，可以再恢复回去。

在登录了 Cloudflare 的终端、仓库根目录下执行：

```bash
pnpm exec wrangler d1 time-travel info loom
```

```bash
pnpm exec wrangler d1 time-travel restore loom --timestamp=<UNIX 时间戳>
```

Time Travel 不是长期备份。要保留更久，可以定期导出 SQL：

```bash
pnpm exec wrangler d1 export loom --remote --output loom-backup.sql
```

导出命令的参数以 `pnpm exec wrangler d1 export --help` 为准；导出文件的恢复方式与格式细节待真实部署后在本节补充。

## 升级

一键部署在你自己的 GitHub 账号创建仓库副本，Cloudflare 监听它的 `main` 分支：把上游更新合并进副本并推送，Cloudflare 就会自动构建、部署，并执行新的数据库迁移。

```bash
git clone https://github.com/<你的用户名>/<部署时创建的仓库名>.git
cd <仓库名>
git remote add upstream https://github.com/huaiminyetnotsleep/loom.git
git fetch upstream
git merge upstream/main
git push
```

如果你的副本在 GitHub 上显示为 fork，也可以直接用仓库页面的 Sync fork 按钮代替上面的 merge 和 push。

升级时新代码先上线、迁移随后执行，因此短暂窗口内接口可能行为不一；完成后打开页面确认正常即可。

## 方式二：命令行部署

适合不想经过 GitHub、或想直接从本地部署的情况。前提：Node.js 22.12+、pnpm 10，已完成 `pnpm install`。

```bash
pnpm exec wrangler login
```

登录会打开浏览器授权（或用 `CLOUDFLARE_API_TOKEN` 环境变量，需要 Workers Scripts 与 D1 的编辑权限）。然后：

```bash
pnpm build
```

```bash
pnpm exec wrangler deploy
```

（等价于在仓库根目录执行 `npx wrangler deploy`。）先构建前端（`wrangler deploy` 要求 `apps/web/dist` 已存在），再部署 Worker——首次执行自动创建名为 `loom` 的 Worker 和 D1 数据库；表结构由应用在首次请求或定时触发时自动迁移。

在本机终端首次部署后，wrangler 可能把自动创建的 `database_id` 写回根目录的 `wrangler.jsonc`。**不要提交这个改动**，用 `git checkout wrangler.jsonc` 还原即可；不写回也不影响后续部署。

## 推送自动部署（Workers Builds）

命令行部署的 Worker 也可以接入 Git：Cloudflare 控制台 → 该 Worker → Settings → Builds → Connect，选择 GitHub 仓库（用一键部署的副本仓库，或本仓库）。连接时构建与部署命令保持默认即可（构建命令来自仓库 `package.json` 的 `build` 脚本，部署命令为官方的 `npx wrangler deploy`）；之后每次推送到生产分支都会自动构建、部署，新迁移由应用自动执行。

注意：同一 Cloudflare 账号里 Worker 和 D1 的名字都是 `loom`，一键部署和命令行部署指向的是同一组资源；但若你**尚未部署过**，两条路径只能先走一条——第二条会因资源重名而失败。

## 变量与密钥

`LOOM_SETUP_TOKEN` 等敏感值请用 **Secret** 类型添加：控制台该 Worker → Settings → Variables and Secrets → 类型选 Secret，或执行 `pnpm exec wrangler secret put LOOM_SETUP_TOKEN`。Secret 不会被部署清除，也不会以明文出现在配置里。

一键部署页填入的令牌是普通变量而非 Secret（明文可见）：初始化完成后建议删除该变量，或改为 Secret 类型。

控制台里配置的**普通变量**默认会被 `wrangler deploy` 清除（部署按配置重建绑定）。本仓库已在 wrangler.jsonc 配置 `keep_vars: true`，部署时会保留它们；用其他配置部署时请加同样的选项。

## 已知未验证事项

以下环节依赖真实 Cloudflare 账号，尚未实测：

- Workers Builds 推送部署的预填命令与构建环境行为；
- 自定义域名配置；
- Time Travel 恢复与导出命令在真实库上的执行；
- 两条 Cron（`0 3 * * *` 与 `0 * * * *`）在真实 Cloudflare 账号上的自动触发，以及生产 D1 上的定时派发与任务日志写入/清理（本地 Miniflare 运行时的 scheduled 触发已验证）；
- 真实 Cloudflare 生产运行时的 `Intl` 时区数据库与本地 Node / workerd 的具体行为差异（本地只用 workerd/Miniflare 对比过选定的时区操作，未在真实线上执行系统时区相关的端到端验收）。
