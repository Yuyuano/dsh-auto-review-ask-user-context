# Project Overview
一个 DeepSeek Harness（DSH）Host bundle：把用户对 `ask_user_question` 的回答、timed 提问的迟到回答与审批弹窗的 `allowed-once` 批准补进 Auto review 评审请求，避免已给出的授权被当成缺失；纯 ESM JavaScript、零运行时依赖、无构建步骤（Node ≥ 24.22.3，DSH `>=0.3.0-rc.1`，测试为 Node 原生脚本）。

## Essential Commands
- 安装依赖：无（零运行时依赖，也没有构建步骤，不需要 `npm install`）
- 运行测试：`npm test`（修改 `index.js` / `answers.js` 后必须运行）
- 包自检：`npm run check`（CI 同款：清单 / patch / locale / 图标 / 版本号说明 / OIDC 工作流 / 脱敏）
- 打包核对：`npm run pack:dry`
- 发版：改 `version` + `CHANGELOG.md` → 提交 → `git tag vX.Y.Z` → `git push origin main --tags`（自动创建 Release 并发布 npm）

## Global Guardrails
- **禁止修改 DSH 安装**：`app.asar`、`node_modules`、profile 的 `package.json` / `cordis.patch.yml`、任何 shipped 包都不许改；只用公开扩展点（`llm/stream` waterfall 与 `sessions` 服务）。
- **运行时零依赖**：`index.js` 只 import `./answers.js`，`answers.js` 不 import 任何东西；不要引入 `@deepseek-ai/*` 或第三方依赖。
- **Fail open**：任何意外都必须 `next()` 原样返回未修补请求，绝不能打断评审路径。
- **只读 Session**：不追加事件、不注册投影、不改权限 / 审批策略、不装工具守卫。
- **不在最后一条消息之后注入**：Auto review 把最后一条当作待审调用。
- **按调用槽位配对**：每个日志调用（含未回答）占一个槽位；评审可见调用数不一致时保守跳过，绝不把旧授权贴到同参数的新调用。
- **版本声明必须经过验证**：`engines.dsh` 的下限只写实际核对过的 DSH 版本（当前 `>=0.3.0-rc.1`，按维护要求不设上界，后续版本会直接加载）；修改前先核对 DSH 源码。`version` 只在 `package.json`，发版时同步两个 README 的徽章与首行、`CHANGELOG.md` 和 `v*` 标签。
- **发布走 OIDC**：不要添加 `NPM_TOKEN` 或手动 `npm publish`；`publish.yml` 必须保留 `id-token: write` 且不依赖 token / secrets。
- **发布文件清单**：增删随包发布的文件时同步 `package.json` 的 `files`；CI 会核对 `npm pack` 清单。
- **安全**：不提交本机路径、Session id、凭据、日志或含个人数据的评审转写；`npm run check` 会扫描这些模式。

## Context Routing
- 项目职责、安装、评审机制与真机验证记录：见 [`README.md`](README.md)（英文镜像 [`README.en.md`](README.en.md)）
- 发布、npm OIDC 与插件市场规则：见 [`PUBLISHING.md`](PUBLISHING.md)
- 版本历史与兼容性变更：见 [`CHANGELOG.md`](CHANGELOG.md)
- 目录结构、测试不变量、改动清单与代码风格：见 [`docs/agent-guides/development.md`](docs/agent-guides/development.md)
- 版本声明、发版流程与 Release 说明：见 [`docs/agent-guides/releasing.md`](docs/agent-guides/releasing.md)
- Auto review 真机验证流程（A/B/C）：见 [`docs/agent-guides/live-verification.md`](docs/agent-guides/live-verification.md)
