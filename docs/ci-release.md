# CI 与发版流程

本文描述从提交代码到发布版本的完整自动化链路，以及每个环节的校验规则。配置入口：

| 文件                            | 作用                                        |
| ------------------------------- | ------------------------------------------- |
| `.github/workflows/ci.yml`      | 代码检查、测试与镜像构建                    |
| `.github/workflows/release.yml` | release-please 发版自动化与 Docker 镜像发布 |
| `commitlint.config.js`          | 提交消息规范规则，本地钩子与 CI 共用        |
| `.husky/commit-msg`             | 本地提交拦截钩子（安装依赖时自动激活）      |

除仓库内文件外，GitHub 上还有两处**仓库设置**与这套流程相关：一处是发版必需、需要立即配置，一处是开源后启用，见[仓库设置](#仓库设置)。

## 流程总览

一条变更从写代码到进入 main：

```mermaid
flowchart TD
    A["本地 git commit"] --> B{"husky 钩子<br/>commitlint 校验提交消息"}
    B -- "不符合规范：提交失败，按提示修改" --> A
    B -- "符合规范" --> C{"选择入口"}
    C -- "小改动" --> D["直接 push 到 main"]
    C -- "功能开发或外部贡献" --> E["开 PR"]
    E --> F{"PR 校验<br/>冲突 · 标题 · 六项检查"}
    F -- "有冲突：合并按钮锁定" --> G["贡献者解决冲突后重推"]
    F -- "红叉：某项检查失败" --> H["修复后重推"]
    G --> E
    H --> E
    F -- "全绿" --> I["squash 合并<br/>PR 标题成为提交消息"]
    D --> J{"CI 校验推送的提交消息"}
    J -- "不合规：红叉提示" --> K["release-please 忽略该提交<br/>变更不进变更日志"]
    J -- "合规" --> L["release-please 记入 Release PR"]
    I --> L
```

发版环节独立于开发，只有一个入口：

```mermaid
flowchart TD
    A["main 上的 feat / fix 提交"] --> B["release-please 自动维护常驻 Release PR<br/>算好下一个版本号与变更说明"]
    B -- "不想发版：放着不合并" --> C["main 继续开发<br/>新变更自动累积进 PR"]
    B -- "想发版：合并 Release PR" --> D["自动打 v0.x.y 标签"]
    D --> E["自动更新 CHANGELOG.md"]
    D --> F["自动创建 GitHub Release"]
    D --> G["自动构建多架构镜像<br/>推送 GHCR：完整版本 · 主版本 · latest"]
    C -.-> A
```

## 本地：提交前拦截

每次 `git commit` 时，husky 钩子用 commitlint 校验消息，不符合规范**直接提交失败**，并显示具体违反的规则，例如：

```text
✖   subject may not be empty [subject-empty]
✖   type may not be empty [type-empty]
```

极少数需要绕过时（如临时提交待整理的分支），用 `git commit --no-verify`；CI 仍会校验。

提交消息格式为 `<type>(可选范围): 描述`，`!` 表示破坏性变更。类型决定版本号：

| 提交消息                              | 含义       | 版本变化                           |
| ------------------------------------- | ---------- | ---------------------------------- |
| `fix: 修复域名日期校验`               | 修 bug     | 修订号 +1                          |
| `feat: 新增域名导入`                  | 新功能     | 次版本 +1                          |
| `feat!: 重构认证流程`                 | 破坏性变更 | 0.x 阶段次版本 +1，1.0 后主版本 +1 |
| `docs:` `chore:` `ci:` `refactor:` 等 | 不影响功能 | 不发版、不进变更日志               |

范围可自由命名，如 `fix(web):`、`feat(api):`。

## CI 检查

`ci.yml` 的触发时机：

| 事件                | 运行的任务                                 |
| ------------------- | ------------------------------------------ |
| 开 PR / PR 有新推送 | `commit-check`、`checks`、`test`、`docker` |
| push 到 main        | `commit-lint`、`checks`、`test`、`docker`  |

任务明细：

| 任务                                       | 校验内容                                                   | 超时    |
| ------------------------------------------ | ---------------------------------------------------------- | ------- |
| `Conventional commit title`                | PR 标题符合提交规范（squash 时标题就是最终提交消息）       | 5 分钟  |
| `Conventional commit messages`             | 本次推入 main 的提交消息符合规范（含网页端编辑产生的提交） | 5 分钟  |
| `Format, lint, typecheck, build (Node 24)` | 格式检查、ESLint、类型检查、完整构建                       | 15 分钟 |
| `Tests (Node 22)` / `Tests (Node 24)`      | 完整测试，两个 Node 版本各跑一遍                           | 15 分钟 |
| `Docker image build`                       | 完整构建镜像但不推送，打包错误在此暴露                     | 30 分钟 |

冲突检测由 GitHub 内置：PR 与 main 有冲突时合并按钮直接锁定，与 CI 无关。

`Docker image build` 依赖前两类任务全绿（`needs`）：格式、lint、类型或测试任一失败时，镜像构建自动跳过，不浪费构建时间；代价是全绿时它要等前面任务跑完才开始。

**当前状态**：分支保护尚未启用，红叉只是显示，合并按钮仍可按下；启用后红叉将锁死合并。PR 上连续推送会自动取消上一次未完成的运行。

## 发版

发版唯一入口是合并 release-please 维护的常驻 Release PR：

1. 日常 `feat:` / `fix:` 提交进 main 后，Release PR 自动累积变更并算好下一个版本号。
2. 想发版时合并它，标签、`CHANGELOG.md`、GitHub Release 全部自动生成；随后同一工作流自动构建多架构镜像（amd64 / arm64）并推送到 GHCR，打上完整版本（如 `0.0.2`）、主版本（`0`）与 `latest` 三个标签。
3. 不想发版就放着不动，零成本。

镜像构建放在发版工作流内而不是单独的工作流，是因为 `GITHUB_TOKEN` 创建的 tag 和 release 不会触发其他工作流（GitHub 防止递归触发的设计）；发版任务用 release-please 的 `version` / `major` 输出生成镜像标签，普通提交合并时 `releases_created` 为 false，镜像任务自动跳过。

版本号、`package.json` 的 `version` 字段、`CHANGELOG.md` 由同一次合并更新，三者天然一致。首个版本通过提交消息里的 `Release-As: 0.0.1` 脚注钉住。合并策略建议始终选 squash；普通合并产生的 `Merge pull request …` 提交会被校验自动放行，不受影响。

`CHANGELOG.md` 由 release-please 生成并维护，格式由它决定，已在 [.prettierignore](../.prettierignore) 中排除 Prettier 检查。

## 仓库设置

### 允许 Actions 创建 PR（发版必需，立即配置）

GitHub 默认禁止 Actions 机器人创建 PR。不开此开关，发版工作流会在创建 Release PR 的最后一步失败：

```text
Error: release-please failed: GitHub Actions is not permitted to create or
approve pull requests.
```

配置方法：

1. 打开仓库 **Settings → Actions → General**，拉到 **Workflow permissions** 一节；
2. 勾选 **Allow GitHub Actions to create and approve pull requests**；
3. 点 **Save**。

工作流失败后开启的，到 Actions 页面找到那次运行，点右上角 **Re-run jobs** 重跑，release-please 会复用已建好的分支继续。仓库内的工作流已各自声明所需权限，不受此页其他开关影响。

### 分支保护（开源后启用）

仓库公开后在 GitHub 设置启用：Settings → Branches → Add rule → Branch name pattern 填 `main` → 勾选 **Require status checks to pass before merging**，选择以下六个必需检查：

- `Conventional commit title`
- `Conventional commit messages`
- `Format, lint, typecheck, build (Node 24)`
- `Tests (Node 22)`
- `Tests (Node 24)`
- `Docker image build`

两个开关**不要**勾选：`Require a pull request before merging`（会禁止直推 main）和 `Do not allow bypassing the above settings`（会禁止管理员绕过）。这样规则对外部 PR 硬拦截，维护者保留直接推送的灵活度。注意 GitHub 免费账号的私有仓库不支持分支保护，公开仓库免费。

## 常见问题

- **改动没出现在变更日志**：提交消息用了 `docs:` / `chore:` 等不触发发版的类型，或消息不符合规范被 release-please 忽略。
- **PR 标题写错了**：合并前直接编辑 PR 标题即可，检查会重跑。
- **坏消息已经推上 main**：红叉只是提示，提交已入历史无法自动修复；该变更不会进发版，如需补记，用一个规范的消息描述该变更后再提交一次。
- **本地钩子没生效**：确认执行过 `pnpm install`（安装时自动运行 `prepare` 脚本激活钩子）。
- **发版工作流报 "not permitted to create or approve pull requests"**：按「仓库设置 → 允许 Actions 创建 PR」开启权限，然后 Re-run 那次失败的运行。
- **Release PR 不出现**：确认 main 上有 `feat:` / `fix:` 提交，且 `Release-As` 脚注写在上次发版之后的某条提交消息正文里；纯 `docs:` / `chore:` 提交不会产生发版 PR。
