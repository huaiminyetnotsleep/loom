# 登录与会话流程

本文描述当前代码中的单用户密码登录、会话校验和退出流程。

## 总体流程

```mermaid
flowchart TD
    A[用户打开应用] --> B[前端请求 GET /api/auth/state]
    B --> C{管理员密码已设置?}
    C -- 否 --> D[显示首次设置密码表单]
    D --> E[POST /api/auth/setup]
    E --> F0{LOOM_SETUP_TOKEN 配置且匹配?}
    F0 -- 否 --> F1[返回 503 或 403]
    F0 -- 是 --> F[校验密码并生成盐与 PBKDF2 哈希]
    F --> G[保存单用户凭据]
    G --> G1[初始化系统时区：有效则写入，否则回退 UTC；失败不影响初始化]
    C -- 是 --> H{当前会话有效?}
    H -- 是 --> I[显示域名管理页面]
    H -- 否 --> J[显示登录表单]
    J --> K[POST /api/auth/login]
    K --> L{输入有效且管理员已初始化?}
    L -- 否 --> M[返回 400 或 409]
    L -- 是 --> N[按来源原子预留登录尝试配额]
    N --> O{配额可用?}
    O -- 否 --> P[返回 429]
    O -- 是 --> Q[使用数据库中的盐和迭代次数校验密码]
    Q --> R{密码正确?}
    R -- 否 --> S[返回 401]
    R -- 是 --> T[清理过期会话并创建新会话]
    G1 --> U[响应 Set-Cookie: loom_session]
    T --> U
    U --> I
    I --> V[同源请求自动携带 Cookie]
    V --> W[服务端哈希令牌并查询未过期会话]
    W --> X{会话有效?}
    X -- 是 --> Y[执行受保护的业务接口]
    X -- 否 --> Z[返回 401]
    I --> AA[用户退出登录]
    AA --> AB[删除当前会话并清除 Cookie]
```

## 首次设置密码

1. 前端请求 `GET /api/auth/state`，服务端返回 `isSetup` 和 `isAuthenticated`。
2. 未设置密码时，前端显示初始化表单，向 `POST /api/auth/setup` 提交密码、初始化令牌，以及前端尝试读取一次的当前浏览器时区 `timeZone`（可选）。当前密码要求为 12 至 256 个字符；令牌来自部署环境变量 `LOOM_SETUP_TOKEN`（Cloudflare 上为同名 Worker 变量），至少 32 个字符，例如 `openssl rand -hex 32` 的输出。
3. 服务端要求令牌已配置且不少于 32 个字符，未配置或过短返回 `503 setup_token_unconfigured`；缺失或不匹配返回 `403 invalid_setup_token`。比对在双方各取 SHA-256 后进行常数时间比较。
4. 服务端生成 16 字节随机盐，使用 PBKDF2-SHA256 和默认 310,000 次迭代派生密码哈希；`app_user` 表保存盐、哈希和迭代次数，不保存密码明文。
5. 管理员创建成功后、建立会话前，服务端用初始化请求里的 `timeZone` 初始化系统时区：合法 IANA 时区或 UTC 写入 `app_settings` 的 `system.timezone`；缺失、格式异常或非法（含固定偏移）时回退写入 `UTC`。只有该键尚不存在时才写入，因此并发显式保存的系统时区不会被覆盖；写入失败只记录固定告警，不影响设置成功。登录和重复初始化不会改动系统时区。详见[系统时区](system-time-zone.md#新安装与首次初始化)。
6. 设置成功后创建会话，响应 `201` 并通过 `Set-Cookie` 下发令牌，用户无需再次登录。初始化令牌至此失效，可从环境中移除。

**重要：**应用不生成、不打印初始化令牌，它只存在于部署环境。忘记令牌时换一个新值即可；空实例未配置令牌时无法初始化，这是有意设计。

## 登录和限速

前端向 `POST /api/auth/login` 提交密码。服务端先确认已初始化，然后在验证密码之前原子预留登录尝试配额；使用已保存的盐、哈希和迭代次数校验密码。密码错误返回 `401 invalid_credentials`，配额用尽返回 `429 locked_out`。

当前固定窗口为 15 分钟，每个来源最多 5 次**尝试**，成功和失败都计入。Node 直连使用连接地址；Worker 使用 Cloudflare 边缘覆盖的 `CF-Connecting-IP` 请求头。Node/Docker 入口设置 `LOOM_TRUST_PROXY=1` 后，改按 `X-Forwarded-For` 的最后一项（可信代理追加的真实访客地址）计数；开关未开启但请求带有该头时，应用会在日志中提示一次。无法取得可信来源时（例如本地 `wrangler dev`）使用共享来源桶，不同客户端会共用配额、相互影响。本地调试需要模拟多个来源时，可以手动设置该请求头；但只有在可信代理之后或 Cloudflare 边缘，这个值才不可被客户端伪造。该限速不是完整的公网防爆破或抗资源耗尽方案。

登录成功后会清理已过期会话，再创建新会话。清理和创建是独立数据库操作，不应假定二者在同一事务中。

## 浏览器记住密码与应用内「记住密码」

登录页同时支持浏览器/密码管理器的自动填充，以及应用自身的「记住密码」预填。

### 浏览器与密码管理器

- 表单最前面有一个视觉隐藏的用户名输入，固定值为 `loom-admin`，带 `autocomplete="username"`。它只用 `sr-only` 隐藏，不能用 `type="hidden"` 或 `display:none`，否则密码管理器会忽略。登录和首次设置密码表单共用该值，改密码时浏览器会更新同一账号的记录。
- 登录密码：`name="password"`、`autocomplete="current-password"`；初始化密码与确认密码：`name="password"` / `name="confirmPassword"`、`autocomplete="new-password"`；初始化令牌：`name="setupToken"`、`autocomplete="off"`。
- 校验与提交都从表单 DOM（`FormData`）读取值：浏览器自动填充可能不触发 `onChange`，不能只依赖 React 状态。
- 每个密码类输入框都有显示/隐藏按钮（`type="button"`，不提交表单）；校验通过后按钮状态重置为掩码，提交瞬间字段为 password 类型。

### 应用内「记住密码」

- 只有用户手动提交登录或初始化表单且成功时，才按「记住密码」勾选状态处理保存值：勾选则保存本次输入的密码，未勾选则清除之前保存的值。
- 保存值写入浏览器 `localStorage`（键 `loom.remembered-password`），用固定盐与当前域名组成的密钥做异或后再 Base64 编码，属于**可逆混淆而非加密**：能读取浏览器存储的人可以还原密码。勾选时表单会提示只在可信设备上使用。
- 记住的密码只用于预填：登录表单挂载时回填保存的密码并默认勾选「记住密码」，但不会自动提交登录，也不会自动跳转首页。运行中遇到 401、启动时会话已过期、刷新或重开页面、认证状态查询失败时，都必须由用户主动提交表单才能登录。
- 认证状态查询失败且本地有保存密码时，显示预填的登录表单而不是初始化表单；没有保存密码时保持原有行为（显示初始化表单）。
- 清除时点：主动退出登录时清除保存值（即使退出接口失败）；手动登录失败时保留保存值（可能是误输）；会话过期（如受保护请求返回 401）时保留保存值，供下次登录预填；之后手动登录成功，再按当次勾选状态保存或清除。
- 服务端会话与 Cookie 不受影响，仍为 8 小时固定有效期。

## 会话令牌如何传递与校验

1. 服务端生成 32 字节加密随机令牌；只把令牌的 SHA-256 哈希及过期时间写入 `auth_session`。新会话有效期为 8 小时；已有会话的过期时间不会自动改变。
2. 令牌原文通过响应头 `Set-Cookie` 放入名为 `loom_session` 的 Cookie，包含 `HttpOnly`、`SameSite=Lax` 和 `Path=/`。请求本身是 HTTPS、或代理在 `X-Forwarded-Proto` 中声明 HTTPS 时，自动加上 `Secure`；无需配置开关（已移除的 `LOOM_SECURE_COOKIES` 只会触发日志中的废弃提示）。
3. 前端 API 客户端使用 `credentials: 'same-origin'`，浏览器向同源接口请求时自动通过请求头 `Cookie: loom_session=<token>` 发送令牌；不是通过 `Authorization: Bearer` 发送。
4. 受保护接口从 Cookie 读取令牌，计算 SHA-256，查询匹配且尚未过期的会话。没有令牌、会话不存在或已过期时返回 401；每次校验只查询，不清理过期记录。
5. 退出登录时，服务端删除当前令牌对应的会话并清除 Cookie。其他会话不会因此自动退出；前端同时清除认证状态和查询缓存。

`HttpOnly` 可阻止页面脚本直接读取 Cookie，但不能阻止 XSS 脚本借用用户会话发请求。令牌是持有者凭证：如果原始 Cookie 被窃取，持有者可在其过期或被撤销前重放。

## 当前安全边界

- 当前仅 `/api/domains`、`/api/domains/*` 与 `/api/tags` 明确配置了会话守卫；新增业务 API 必须显式接入保护。
- Secure Cookie 按请求自动判断：HTTPS 或 `X-Forwarded-Proto: https` 时开启。伪造该请求头只会让自己的浏览器拒发 Cookie，影响限于请求者自身。
- 初始化已由 `LOOM_SETUP_TOKEN` 保护（至少 32 个字符）。增删改接口校验 Origin：来自其他站点的请求返回 `403 origin_mismatch`，且不消耗登录限速配额。反向代理必须保留 `Host` 与 `X-Forwarded-Proto`（Caddy 默认满足；Nginx 需配置 `proxy_set_header Host $host` 与协议头）。
- 新密码的 PBKDF2 迭代次数按平台而定：Node/Docker 为 310,000 次；Workers 受运行时上限（100,000 次，超限直接报错）取 100,000 次。验证按库中存储的次数执行，两端互不影响；本机 workerd 不强制该上限，因此该差异只在真实环境暴露。
- 真实 Cloudflare D1 与生产网络已于 2026-12-09 实测（部署、迁移、初始化与登录全链路，见[部署验证](deployment-validation.md)）。

## 代码位置

- 认证路由与会话守卫：[apps/api/src/modules/auth/routes.ts](../apps/api/src/modules/auth/routes.ts)
- 认证业务逻辑：[apps/api/src/modules/auth/service.ts](../apps/api/src/modules/auth/service.ts)
- 平台入口（会话 Cookie 与可信来源）：[apps/api/src/node.ts](../apps/api/src/node.ts)、[apps/api/src/worker.ts](../apps/api/src/worker.ts)
- 业务路由的守卫接入：[apps/api/src/app.ts](../apps/api/src/app.ts)
- 密码、令牌和 Cookie 辅助函数：[packages/contracts/src/auth.ts](../packages/contracts/src/auth.ts)
- 认证数据库操作：[packages/database/src/auth.ts](../packages/database/src/auth.ts)
- 前端认证状态和请求封装：[auth store](../apps/web/src/stores/auth.ts)、[API client](../apps/web/src/api/client.ts)
