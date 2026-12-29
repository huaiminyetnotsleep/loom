# Changelog

## [0.7.0](https://github.com/huaiminyetnotsleep/loom/compare/v0.6.0...v0.7.0) (2026-12-29)


### Features

* **api:** 新增系统时区设置接口与首次初始化支持 ([f2f3e02](https://github.com/huaiminyetnotsleep/loom/commit/f2f3e026a89304f0f9d32993a53ab2f81d02eb5e))
* **contracts:** 新增系统时区契约与本地日期时间计算 ([4e051bc](https://github.com/huaiminyetnotsleep/loom/commit/4e051bc35ed52da1a8d45e903b433068544cb8df))
* **domains:** 按系统时区统一域名到期判断与跨日刷新 ([c0d676c](https://github.com/huaiminyetnotsleep/loom/commit/c0d676c3f0ceb014978be118ab52bd790abe21ea))
* **notifications:** 按系统时区调度提醒并按本地日期去重 ([e3574dd](https://github.com/huaiminyetnotsleep/loom/commit/e3574dd29e7aa20ff228438cc81e31621e1d1e50))
* **notifications:** 通知设置提醒时刻改为整点选择 ([add53ac](https://github.com/huaiminyetnotsleep/loom/commit/add53acc52ee064e65bbf5a80e38d7c4fab08a8a))
* **operation-logs:** 按系统时区展示操作时间并筛选今天的日志 ([acd835d](https://github.com/huaiminyetnotsleep/loom/commit/acd835dd62943f5d68d6141e03232475fa7bb83e))
* **task-logs:** 接入整点调度、自动留痕与手动任务后端 ([c655f55](https://github.com/huaiminyetnotsleep/loom/commit/c655f5530ee6df7c46a17f8ca1369c3e34dba7ab))
* **task-logs:** 新增任务日志契约、仓储与数据库迁移 ([44d272c](https://github.com/huaiminyetnotsleep/loom/commit/44d272c13dec903c21931eb7d83c44b2b42176c0))
* **task-logs:** 新增任务日志页面、详情与手动执行弹窗 ([a7909e7](https://github.com/huaiminyetnotsleep/loom/commit/a7909e78d2490fb144546bd29f7e2a8ccf5dd0b0))
* **web:** 新增系统时区设置页面与全局时区加载 ([55521d3](https://github.com/huaiminyetnotsleep/loom/commit/55521d30b14c1af1d72546e9780aec8289300ac6))


### Bug Fixes

* **web:** 跨午夜延迟校准系统日期并补充时区错误提示 ([1f57628](https://github.com/huaiminyetnotsleep/loom/commit/1f57628a811987c89afc42dc8c43bae4ab0029ec))
* **web:** 避免域名批量删除成功后弹窗退场误报选择失效 ([a68fd75](https://github.com/huaiminyetnotsleep/loom/commit/a68fd758efc4732bcde0a621a1d1f26d54879458))

## [0.6.0](https://github.com/huaiminyetnotsleep/loom/compare/v0.5.0...v0.6.0) (2026-12-27)


### Features

* **accounts:** 支持在账号表单中快捷新建并关联站点 ([cfaca21](https://github.com/huaiminyetnotsleep/loom/commit/cfaca21d8d4c1898f9557c8e547839ab32840a7f))
* **accounts:** 统一账号列表与筛选项的加载失败提示和重试交互 ([bd3f7f0](https://github.com/huaiminyetnotsleep/loom/commit/bd3f7f023fa0cabfc012d55073306dd64600de0f))
* **api:** 新增操作日志存储与只读查询接口 ([7eee059](https://github.com/huaiminyetnotsleep/loom/commit/7eee05912e40fda7e76d5b98d66ba84802222386))
* **api:** 自动清理超过 30 天的操作日志 ([3b83f49](https://github.com/huaiminyetnotsleep/loom/commit/3b83f497791b9fbf4c88487d2f61d9d8e5636efd))
* **api:** 记录域名、站点和账号的关键操作及关联变更 ([c517e63](https://github.com/huaiminyetnotsleep/loom/commit/c517e63d9ab3cb5704f2de47263c59bdf68ecf74))
* **api:** 采集操作设备与可信 IP，记录认证操作日志 ([fe48a64](https://github.com/huaiminyetnotsleep/loom/commit/fe48a64132a1cbb1bbf6f6c346fa81c07c8af9e5))
* **domains:** 域名列表展示免费状态和购买、续费金额 ([431e5e2](https://github.com/huaiminyetnotsleep/loom/commit/431e5e258aa57340b9cf52e7dc9fda6dae43108b))
* **domains:** 域名表单支持填写免费状态和购买、续费金额 ([052a551](https://github.com/huaiminyetnotsleep/loom/commit/052a551de47de4e2f237019a67caff07dca6582a))
* **domains:** 支持在域名表单中快捷新建并关联站点和账号 ([1f47e9a](https://github.com/huaiminyetnotsleep/loom/commit/1f47e9a05e3fbaaddbbbfeecf3bd67dd348d2288))
* **domains:** 支持记录域名的免费状态和购买、续费金额 ([0c17a75](https://github.com/huaiminyetnotsleep/loom/commit/0c17a754f228f4323f5bc988a22c344ade17c363))
* **domains:** 统一域名列表与筛选项的加载失败提示和重试交互 ([81a4c81](https://github.com/huaiminyetnotsleep/loom/commit/81a4c815e0e9920f66d7189a1dc756f731c0717e))
* **notifications:** 新增通知发送核心 ([b9e709a](https://github.com/huaiminyetnotsleep/loom/commit/b9e709a3e4736098bbf40e1ef5f73701bed76771))
* **notifications:** 新增通知契约、数据表与仓储 ([4b63444](https://github.com/huaiminyetnotsleep/loom/commit/4b63444021ef9ce6f1f7759b701af2163bad6679))
* **notifications:** 新增通知派发、写操作后即时派发与定时任务 ([fb6e666](https://github.com/huaiminyetnotsleep/loom/commit/fb6e6669c4bfb20920540be0dc254df9408ad3d0))
* **notifications:** 新增通知渠道与设置接口、关键操作入队和到期扫描 ([95c4326](https://github.com/huaiminyetnotsleep/loom/commit/95c4326ebbaa3abbd01169b87064a2ecba924a08))
* **sites:** 统一站点列表、分类和常用站点的加载失败提示与重试交互 ([8eefbcb](https://github.com/huaiminyetnotsleep/loom/commit/8eefbcb12e3b66fe4d84a473913231b5bd4eb20e))
* **web:** 支持快捷新建站点与新建账号时固定所属站点 ([0111def](https://github.com/huaiminyetnotsleep/loom/commit/0111def36d8142363497009651afd06db4ff05a8))
* **web:** 新增操作日志页面、筛选查询与响应式详情展示 ([78685c3](https://github.com/huaiminyetnotsleep/loom/commit/78685c3e9ec0ea152ae46df0c9e4fde3be1ad626))
* **web:** 新增通知设置页 ([0b02c96](https://github.com/huaiminyetnotsleep/loom/commit/0b02c9634860d3281a20b0cdfa040781a5ef370a))
* **web:** 统一数据加载失败状态与弹窗重试提示 ([d335763](https://github.com/huaiminyetnotsleep/loom/commit/d33576344e522013255965f585b83e71f32fa802))
* **web:** 账号和域名加详情抽屉，统一列表页的工具栏、空态与卡片 ([e133d9a](https://github.com/huaiminyetnotsleep/loom/commit/e133d9a7c69704033bb2346f2aba1aa3e0cf6e84))


### Bug Fixes

* **api:** 列表搜索改用字面子串匹配，修复 D1 上长搜索词报错 ([2057c8e](https://github.com/huaiminyetnotsleep/loom/commit/2057c8ed94024d7175ebe454d42697d5546b7254))
* **domains:** 列表加载失败时隐藏批量操作栏，避免操作不可见的记录 ([d913cc1](https://github.com/huaiminyetnotsleep/loom/commit/d913cc17d8dfd50f277500d21940ac5defaa7b2b))
* **domains:** 调整域名表格列宽，避免费用列挤压备注 ([2510310](https://github.com/huaiminyetnotsleep/loom/commit/251031015898c73fa5c43b8b2f77fd729e9c8967))
* **notifications:** 关键操作通知附站点链接，发送中停用渠道不再排重试 ([56fa8f5](https://github.com/huaiminyetnotsleep/loom/commit/56fa8f5d14979cc74f8dfb9433902f106e16d1e1))
* **notifications:** 到期提醒按提醒时刻的 UTC 日期去重 ([807ae1b](https://github.com/huaiminyetnotsleep/loom/commit/807ae1b3efa1b7d3fcf354c9ae37d73d338fb8da))
* **notifications:** 到期提醒按提醒时刻的日期计算剩余天数 ([9dc420b](https://github.com/huaiminyetnotsleep/loom/commit/9dc420b7e47d5db6bca9be4545fe20c483ced88a))
* **sites:** 常用站点加载失败时锁定星标和排序 ([5561ad0](https://github.com/huaiminyetnotsleep/loom/commit/5561ad012c5f116875cbe5aacd5f1732e94ac49e))
* **web:** 域名和账号表格固定右侧操作列 ([fc4eee0](https://github.com/huaiminyetnotsleep/loom/commit/fc4eee0b54e33cf4d952c8d756ed8c272bff33eb))
* **web:** 窄屏卡片骨架按真实卡片结构渲染 ([cdf3a9c](https://github.com/huaiminyetnotsleep/loom/commit/cdf3a9c996c7350fbfc48a26c2def54472608fc4))
* **web:** 站点表和账号表的列定义统一供表格与骨架使用 ([1e384c6](https://github.com/huaiminyetnotsleep/loom/commit/1e384c60c565b5fef5f404dd797565b3fe53ad81))
* **web:** 站点表格固定右侧操作列并补充空状态测试 ([a449026](https://github.com/huaiminyetnotsleep/loom/commit/a449026b517dbbdaeba8e415dc9cdab041e9844e))
* **web:** 表单保存失败提示固定在底部操作按钮上方 ([dd5a6f0](https://github.com/huaiminyetnotsleep/loom/commit/dd5a6f0f39da1b5aa3d56c9340eba9b96fdc0ca8))
* **web:** 表格骨架按真实单元格内容对齐列宽和行高 ([6ef1b19](https://github.com/huaiminyetnotsleep/loom/commit/6ef1b1998b7eb43f279d4cac1798a30639ded7a0))
* **web:** 表格骨架改用真表格结构并统一域名表列定义 ([63db794](https://github.com/huaiminyetnotsleep/loom/commit/63db79447f00d514c92f13aa76db20d059ddf652))
* **web:** 输入法组合期间不发起搜索，优化操作日志窄屏工具栏与卡片复制按钮 ([8fd11e4](https://github.com/huaiminyetnotsleep/loom/commit/8fd11e46b23e67cfa5ee0232086313f96c4d9c7d))
* **web:** 过期的复制请求不再弹提示 ([9ebb294](https://github.com/huaiminyetnotsleep/loom/commit/9ebb2944ce3a89a4f405c04244ffde3fb9448453))

## [0.5.0](https://github.com/huaiminyetnotsleep/loom/compare/v0.4.0...v0.5.0) (2026-12-18)


### Features

* **accounts:** 账号页支持按邮箱筛选 ([d8b8721](https://github.com/huaiminyetnotsleep/loom/commit/d8b8721fb25b00a5908b4c6ff155316a761b22bb))
* **domains:** 变更账号与站点关联前提示受影响的域名 ([d95f4d6](https://github.com/huaiminyetnotsleep/loom/commit/d95f4d643112ce17dcd934cc23c368498a73f14a))
* **domains:** 域名表格中的域名改为单行截断并支持复制 ([ee2d8ba](https://github.com/huaiminyetnotsleep/loom/commit/ee2d8baf3b3e72afce8d9d9b6450f5db11e17047))
* **sites:** 新增一次设置站点账号名单的接口 ([86f9044](https://github.com/huaiminyetnotsleep/loom/commit/86f90442677f50fb1ec1e564b93c3a865aa953aa))
* **sites:** 站点表单支持关联已有账号和直接新建账号 ([70c53c7](https://github.com/huaiminyetnotsleep/loom/commit/70c53c7ec5dca820ab772cb8396dbd60468c1349))
* **web:** 新增可输入筛选的下拉并替换选项来自数据的下拉 ([a6c7fb9](https://github.com/huaiminyetnotsleep/loom/commit/a6c7fb91e9fb9b750e828ff2cd1a3cfc348d2ba5))


### Bug Fixes

* **auth:** 记住密码仅自动填充，登录失效后需手动登录 ([cc21d95](https://github.com/huaiminyetnotsleep/loom/commit/cc21d95ba93cfbcb53b45bf8d8e1bfc111656168))
* **domains:** 账号站点名单变化后清掉域名上不合规的账号 ([8c49fe8](https://github.com/huaiminyetnotsleep/loom/commit/8c49fe80763ab7822f9f2be9f1cc7d8bc4abd91c))
* **web:** 限制列表搜索框最小宽度，避免筛选栏控件重叠 ([07f647c](https://github.com/huaiminyetnotsleep/loom/commit/07f647c3e3c61ed9493919e7d14fd1f1148ae30b))

## [0.4.0](https://github.com/huaiminyetnotsleep/loom/compare/v0.3.0...v0.4.0) (2026-12-17)


### Features

* **accounts:** 账号支持挂多个站点并让站点列表带账号数 ([b8adc74](https://github.com/huaiminyetnotsleep/loom/commit/b8adc7420181c0b042522d898541f7c8941db238))
* **accounts:** 账号页支持选择多个站点并按站点筛选 ([ed957fe](https://github.com/huaiminyetnotsleep/loom/commit/ed957fe5317aa0aef4fd291398b3eb66f58fdf33))
* **domains:** 域名支持关联注册商与 DNS 的站点和账号 ([ea8f85b](https://github.com/huaiminyetnotsleep/loom/commit/ea8f85ba17dc4d59772a2723bfa5e526cf3b0c77))
* **domains:** 域名页支持选择注册商与 DNS 的站点和账号 ([9156290](https://github.com/huaiminyetnotsleep/loom/commit/91562903e1609ba0d429a522c7eb424f698b0192))
* **domains:** 批量删除改为单次请求原子删除 ([0617f63](https://github.com/huaiminyetnotsleep/loom/commit/0617f63fad5f5803aca196ac20a8feffb614f3d5))
* **sites:** 支持常用站点拖拽排序与顺序持久化 ([a2461c4](https://github.com/huaiminyetnotsleep/loom/commit/a2461c424afd8818f912407345d02bfdc6855367))
* **sites:** 支持站点分类分组、锚点导航与卡片视图全量加载 ([8c563e4](https://github.com/huaiminyetnotsleep/loom/commit/8c563e4909819e897f96cd7233e1129cedb0011e))
* **sites:** 支持站点收藏、常用分组与收藏状态持久化 ([25d88f6](https://github.com/huaiminyetnotsleep/loom/commit/25d88f674419b2b1e0a8ec5efc1fc418b0bb056f))
* **sites:** 支持表格与卡片视图切换及紧凑站点卡片 ([17d7d1d](https://github.com/huaiminyetnotsleep/loom/commit/17d7d1d96b41d8622daaa70abcce4a3cba860214))
* **sites:** 支持表格多选与批量删除 ([346d688](https://github.com/huaiminyetnotsleep/loom/commit/346d688108849e1243ea661ae722ebda304befe0))
* **sites:** 站点页显示账号数量并可查看账号清单 ([9ac5835](https://github.com/huaiminyetnotsleep/loom/commit/9ac5835d54fb0f389541ccf321185715ac3ef4bc))
* **web:** 统一三页列表分页、表格自适应高度与骨架屏加载 ([a2ab93a](https://github.com/huaiminyetnotsleep/loom/commit/a2ab93a3022ddcaab001b3e640d860c17edb6eb3))


### Bug Fixes

* **accounts:** 账号站点关联变更后刷新站点列表的账号数 ([dcd151e](https://github.com/huaiminyetnotsleep/loom/commit/dcd151e15e20f3c56562eae0579b1d97c85361b5))
* **auth:** 移动端卡片分隔棋盘时高亮点只刷在蛇头可达的一侧 ([c59dd86](https://github.com/huaiminyetnotsleep/loom/commit/c59dd86e4293fb14d39c281b087851580bf33726))
* **domains:** 删除站点时一并清掉域名上同组的账号 ([fba2e46](https://github.com/huaiminyetnotsleep/loom/commit/fba2e462fc9034f36a8564447576ed58de8a4a05))
* **sites:** 搜索防抖间隙内忽略新建勾选 ([341dd8e](https://github.com/huaiminyetnotsleep/loom/commit/341dd8eedabcf69589ed4367c8f6e4d386a28de4))
* **web:** 列表按内容收边并让底部多选栏悬浮不占位 ([46871e8](https://github.com/huaiminyetnotsleep/loom/commit/46871e8a5419bf1b95b4aacb09a8873d553b56e6))

## [0.3.0](https://github.com/huaiminyetnotsleep/loom/compare/v0.2.0...v0.3.0) (2026-12-14)


### Features

* **accounts:** 新增账号管理后端及独立标签筛选 ([596d33c](https://github.com/huaiminyetnotsleep/loom/commit/596d33c818f693365dda769d34d3fe71c67a8782))
* **auth:** 登录页增加贪吃蛇背景与登录成功庆典 ([3ef0cc6](https://github.com/huaiminyetnotsleep/loom/commit/3ef0cc6d034937b07b4c3c5fc33efa98ecec535a))
* **auth:** 登录页支持浏览器记住密码与密码显示切换 ([7a32592](https://github.com/huaiminyetnotsleep/loom/commit/7a32592fa987721b52710562dcc3ca6615f2c425))
* **auth:** 登录页支持记住密码并自动登录 ([ffc55f2](https://github.com/huaiminyetnotsleep/loom/commit/ffc55f2d8eff4f412e5a6444add05d94e1fd636a))
* **web:** 新增账号新建与编辑功能并复用标签输入组件 ([5cb5084](https://github.com/huaiminyetnotsleep/loom/commit/5cb5084f1d5e503139daeb755ebe1d0bb6eddb25))
* **web:** 新增账号管理列表及搜索筛选分页 ([76fe204](https://github.com/huaiminyetnotsleep/loom/commit/76fe20433f8ef7d05ac441c60fdc046b0721dee3))
* **web:** 账号管理支持复制、以此新建、删除与启停 ([e133a43](https://github.com/huaiminyetnotsleep/loom/commit/e133a43651da48f119bfd46ee29c517e32fd5085))
* **web:** 账号管理新增移动端卡片视图及响应式筛选 ([d419f28](https://github.com/huaiminyetnotsleep/loom/commit/d419f287ae920cdb6ee32defa59e1768b05a1aeb))


### Bug Fixes

* **accounts:** 修复账号管理表单提交、启停互斥与边界体验问题 ([53871c6](https://github.com/huaiminyetnotsleep/loom/commit/53871c6034ff5c14095aa962ecdfa03c6de3253d))

## [0.2.0](https://github.com/huaiminyetnotsleep/loom/compare/v0.1.0...v0.2.0) (2026-12-11)


### Features

* **api:** 域名列表支持服务端筛选、搜索、排序与分页 ([89c683b](https://github.com/huaiminyetnotsleep/loom/commit/89c683b7432e8806a9aec0dd45a7ce31c26d7e6c))
* **deploy:** 支持 Cloudflare 一键部署并自动创建 D1 ([0c7f7a5](https://github.com/huaiminyetnotsleep/loom/commit/0c7f7a59613c9fd8574965b9fcce40e126cb0f0a))
* **dev:** 完善本地调试命令与部署文档 ([09baec1](https://github.com/huaiminyetnotsleep/loom/commit/09baec1dd440c108027abcead125f07e7af2172a))
* **domains:** 域名支持标签与注册日期 ([8aa4e92](https://github.com/huaiminyetnotsleep/loom/commit/8aa4e92e3ae67f3fc0a06fae9440fae72ebf5343))
* **domains:** 域名页支持以此新建快捷新增 ([4e28d91](https://github.com/huaiminyetnotsleep/loom/commit/4e28d91036e625591a9414bfa75d796f9d5c4055))
* **domains:** 域名页支持多选与批量删除 ([d5aa29c](https://github.com/huaiminyetnotsleep/loom/commit/d5aa29ce62d2f77bf2692c77445705fc4eee64b1))
* **domains:** 域名页支持标签与注册日期 ([b7c0b0c](https://github.com/huaiminyetnotsleep/loom/commit/b7c0b0cad4f9a5508784f5b94d854e564cc03526))
* **domains:** 域名页支持筛选、搜索、排序与分页 ([f4799d3](https://github.com/huaiminyetnotsleep/loom/commit/f4799d3585bcdb6b99175f1345176d000254e839))
* **domains:** 域名页支持编辑与备注，删除改应用内确认 ([e99c4c1](https://github.com/huaiminyetnotsleep/loom/commit/e99c4c11131101208ee4258f1d13ab022c054da0))
* **domains:** 域名页窄屏改为卡片视图 ([cd02c5e](https://github.com/huaiminyetnotsleep/loom/commit/cd02c5e665a7ce5a53964b4ff45530f040a70197))
* **layout:** 退出登录改为图标弹窗确认并去除遮罩模糊 ([9471de2](https://github.com/huaiminyetnotsleep/loom/commit/9471de2cef47817f9ecc653f45d771730988e3a6))
* **sites:** 新增只读的站点列表页 ([b31db9d](https://github.com/huaiminyetnotsleep/loom/commit/b31db9df747e8bb23726ed5fcb8159f4ce2d93d5))
* **sites:** 新增站点表与站点增删改查接口 ([f12b0ed](https://github.com/huaiminyetnotsleep/loom/commit/f12b0ed13c1c256ba8817168b0cbeeb0017ecc1c))
* **sites:** 站点支持新建、编辑、删除与启用开关 ([bdee839](https://github.com/huaiminyetnotsleep/loom/commit/bdee8396c9a8c1fa38b5d256e8feba76ac247faa))
* **sites:** 站点页新增窄屏卡片视图 ([6ff3622](https://github.com/huaiminyetnotsleep/loom/commit/6ff362262986267938b21f1c36888b7f76b5c765))
* **web:** 上线左侧菜单与顶部 header 的布局外壳 ([80f4752](https://github.com/huaiminyetnotsleep/loom/commit/80f47524137a1bb467e60e06a9842cd313dc7610))
* **web:** 域名页和站点页支持切换每页条数 ([7fa57a1](https://github.com/huaiminyetnotsleep/loom/commit/7fa57a1d720cfc5428d0428c85c5ba43b9e7f47a))
* **web:** 布局外壳支持手机导航抽屉与侧栏折叠 ([27f19b0](https://github.com/huaiminyetnotsleep/loom/commit/27f19b0dc9de8f88db60d2f7163d30a8e315428f))
* **web:** 布局外壳支持深浅色主题切换 ([c2b232a](https://github.com/huaiminyetnotsleep/loom/commit/c2b232af1ae059ba93f890ff13e5eda817bf0b07))
* **web:** 添加 Loom 品牌图标并接入页面、侧栏与登录页 ([09fcbab](https://github.com/huaiminyetnotsleep/loom/commit/09fcbab21070f9d3a6fd394152d1a97b5198892a))
* **web:** 站点与域名操作增加 toast 提示 ([1e6eb96](https://github.com/huaiminyetnotsleep/loom/commit/1e6eb9629d0e77193e62bab68abd5cf62ae2c660))
* **web:** 设计全局统一加载遮罩并优化平滑淡出过渡 ([df7cde6](https://github.com/huaiminyetnotsleep/loom/commit/df7cde6b74fb8d1cf67fea217f463d413b5db00c))


### Bug Fixes

* **auth:** 新密码的 PBKDF2 迭代次数适配 Workers 上限 ([ddc8490](https://github.com/huaiminyetnotsleep/loom/commit/ddc8490cdc0ff0e0ddca21ddf2c4bab207c6048f))
* **deploy:** 部署保留 dashboard 变量并记录首次真实部署 ([dae31ae](https://github.com/huaiminyetnotsleep/loom/commit/dae31ae080699f53260cef3f55a98a27d234617a))
* **domains:** 修复批量选择状态并简化实现 ([6c42ae7](https://github.com/huaiminyetnotsleep/loom/commit/6c42ae7d39c2a5536a80de8e28a0547b04b24496))
* **web:** 登出失败时按钮显示重试提示 ([9a3ac85](https://github.com/huaiminyetnotsleep/loom/commit/9a3ac850345e9bb2020c84694bde5e06f64b02b2))

## [0.1.0](https://github.com/huaiminyetnotsleep/loom/compare/v0.0.1...v0.1.0) (2026-12-09)


### Features

* **auth:** 初始化令牌保护、Secure Cookie 自动判断与代理信任开关 ([fbd4856](https://github.com/huaiminyetnotsleep/loom/commit/fbd4856ab39b18a2658961e6b4cefe1283592872))
* **auth:** 增删改接口校验 Origin 来源并集中错误文案 ([2a01aaf](https://github.com/huaiminyetnotsleep/loom/commit/2a01aaf3e2b82b6d7a747e88b624f96070b7e946))
* **docker:** 接入 GHCR 镜像发布与用户部署文档 ([49d6d70](https://github.com/huaiminyetnotsleep/loom/commit/49d6d7052ab738c20ff11ee9de89da932f9aaaf7))

## 0.0.1 (2026-12-08)


### Continuous Integration

* 新增 CI 检查、提交规范校验与 release-please 发版流程 ([4244a4d](https://github.com/huaiminyetnotsleep/loom/commit/4244a4d712eecc3f7c0e083d7bbd8d397d06556b))
