# 登录与会话流程

本文描述当前代码中的单用户密码登录、会话校验和退出流程。它不是生产安全认证方案；部署前仍需完成文末列出的安全加固。

## 总体流程

```mermaid
flowchart TD
    A[用户打开应用] --> B[前端请求 GET /api/auth/state]
    B --> C{管理员密码已设置?}
    C -- 否 --> D[显示首次设置密码表单]
    D --> E[POST /api/auth/setup]
    E --> F[校验密码并生成盐与 PBKDF2 哈希]
    F --> G[保存单用户凭据并创建会话]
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
    G --> U[响应 Set-Cookie: loom_session]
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
2. 未设置密码时，前端显示初始化表单，向 `POST /api/auth/setup` 提交密码。当前密码要求为 12 至 256 个字符。
3. 服务端生成 16 字节随机盐，使用 PBKDF2-SHA256 和默认 310,000 次迭代派生密码哈希；`app_user` 表保存盐、哈希和迭代次数，不保存密码明文。
4. 设置成功后创建会话，响应 `201` 并通过 `Set-Cookie` 下发令牌，用户无需再次登录。

**重要：**当前初始化接口没有一次性初始化凭据。空数据库实例暴露到公网时，任何能访问接口的人都可能抢先设置密码；不要在公开网络上直接初始化。

## 登录和限速

前端向 `POST /api/auth/login` 提交密码。服务端先确认已初始化，然后在验证密码之前原子预留登录尝试配额；使用已保存的盐、哈希和迭代次数校验密码。密码错误返回 `401 invalid_credentials`，配额用尽返回 `429 locked_out`。

当前固定窗口为 15 分钟，每个来源最多 5 次**尝试**，成功和失败都计入。Node 直连使用连接地址；Worker 使用 Cloudflare 边缘覆盖的 `CF-Connecting-IP` 请求头。无法取得可信来源时（例如本地 `wrangler dev`、未配置可信代理的反向代理）使用共享来源桶，不同客户端会共用配额、相互影响。本地调试需要模拟多个来源时，可以手动设置该请求头；但只有在 Cloudflare 边缘，这个值才不可被客户端伪造。该限速不是完整的公网防爆破或抗资源耗尽方案。

登录成功后会清理已过期会话，再创建新会话。清理和创建是独立数据库操作，不应假定二者在同一事务中。

## 会话令牌如何传递与校验

1. 服务端生成 32 字节加密随机令牌；只把令牌的 SHA-256 哈希及过期时间写入 `auth_session`。新会话有效期为 8 小时；已有会话的过期时间不会自动改变。
2. 令牌原文通过响应头 `Set-Cookie` 放入名为 `loom_session` 的 Cookie，包含 `HttpOnly`、`SameSite=Lax` 和 `Path=/`；`Secure` 是否开启取决于运行入口的配置。
3. 前端 API 客户端使用 `credentials: 'same-origin'`，浏览器向同源接口请求时自动通过请求头 `Cookie: loom_session=<token>` 发送令牌；不是通过 `Authorization: Bearer` 发送。
4. 受保护接口从 Cookie 读取令牌，计算 SHA-256，查询匹配且尚未过期的会话。没有令牌、会话不存在或已过期时返回 401；每次校验只查询，不清理过期记录。
5. 退出登录时，服务端删除当前令牌对应的会话并清除 Cookie。其他会话不会因此自动退出；前端同时清除认证状态和查询缓存。

`HttpOnly` 可阻止页面脚本直接读取 Cookie，但不能阻止 XSS 脚本借用用户会话发请求。令牌是持有者凭证：如果原始 Cookie 被窃取，持有者可在其过期或被撤销前重放。

## 当前安全边界

- 当前仅 `/api/domains` 和 `/api/domains/*` 明确配置了会话守卫；新增业务 API 必须显式接入保护。
- Node / Docker 入口仅在 `LOOM_SECURE_COOKIES=1` 时启用 Secure Cookie；不能仅因为前面有 HTTPS 反向代理就假定它已开启。Worker 当前依据请求协议设置，真实部署行为尚未验证。
- 初始化保护、完整 CSRF 防护，以及 Node 反向代理场景的可信来源解析尚未完成；Worker 依赖 Cloudflare 覆盖 `CF-Connecting-IP`，不能把该请求头当作其他运行时中的可信来源。
- 真实 Cloudflare D1、生产网络与并发限速尚未验证；当前项目不应直接公开部署。

## 代码位置

- 认证路由与会话守卫：[apps/api/src/modules/auth/routes.ts](../apps/api/src/modules/auth/routes.ts)
- 认证业务逻辑：[apps/api/src/modules/auth/service.ts](../apps/api/src/modules/auth/service.ts)
- 平台入口（会话 Cookie 与可信来源）：[apps/api/src/node.ts](../apps/api/src/node.ts)、[apps/api/src/worker.ts](../apps/api/src/worker.ts)
- 业务路由的守卫接入：[apps/api/src/app.ts](../apps/api/src/app.ts)
- 密码、令牌和 Cookie 辅助函数：[packages/contracts/src/auth.ts](../packages/contracts/src/auth.ts)
- 认证数据库操作：[packages/database/src/auth.ts](../packages/database/src/auth.ts)
- 前端认证状态和请求封装：[auth store](../apps/web/src/stores/auth.ts)、[API client](../apps/web/src/api/client.ts)
