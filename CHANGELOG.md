# Changelog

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
