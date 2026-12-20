# 开发细则

由根目录 [`AGENTS.md`](../../AGENTS.md) 路由。改这个仓库前先读它的 Global Guardrails。

## 目录结构

| 路径 | 职责 |
|---|---|
| `index.js` | Host 入口：`apply()`、`Config` schema、同步 `llm/stream` 监听、惰性异步 Session 读取与按 `session.seq` 增量缓存、通道开关、调试快照、`WeakSet` 重分发防递归 |
| `client.js` | Client 入口：`settings.section` + 图标的「自动审查用户答复」设置页；两个通道开关通过 `configForms` 读写 |
| `answers.js` | 纯函数：`collectAnswers`、`collectApprovals`、`injectAnswers`、`injectApprovals`、`callKey`、`isPendingOutcome` |
| `cordis.patch.yml` | 插入 `auto-review-ask-user-context` 行 |
| `locale/en.json`、`locale/zh.json` | 插件页 `meta.title` / `meta.description` / `meta.detail` |
| `icon.svg` | 插件图标 |
| `docs/DETAIL.md`、`docs/DETAIL.zh.md`、`docs/preview.svg` | 插件页单图详情文档与 640×300 功能图（已进 `package.json.files`） |
| `test/answers.test.mjs`、`test/plugin.test.mjs` | 零依赖检查，无测试框架 |
| `scripts/validate.mjs` | 零依赖包自检（清单、版本声明、patch、locale、图标、导入白名单、OIDC 工作流、脱敏） |
| `.github/workflows/ci.yml` | 语法闸门 → 自检 → pack 清单 → Ubuntu / Windows / macOS × Node 24/26 测试矩阵 |
| `.github/workflows/release.yml` | `v*` 标签 → 测试闸门 → 版本 / 标签检查 → 提取 CHANGELOG 小节 → `npm pack` → GitHub Release |
| `.github/workflows/publish.yml` | `v*` 标签 / published Release / 手动 → 测试闸门 → 版本 / 标签检查 → 已发布则跳过 → OIDC `npm publish` |
| `README.md` / `README.en.md` | 中文（主）/ 英文文档 |
| `CHANGELOG.md` | 版本历史；每个版本必须有条目 |
| `PUBLISHING.md` | npm Trusted Publishing、插件市场收录规则 |
| `market/` | 投稿到 awesome-dsh-plugin 的条目暂存，不进入 npm 包 |

## 测试保护的不变量

- `callKey` 包含 `mode`、工具名与 arguments：原生按原始 logged arguments 字符串，PTC 按评审看到的格式化 JSON。
- 每个日志调用都占一个答案 / 审批槽位（未回答为 `undefined`）；同参数第一次 pending、第二次回答时必须贴第二次。评审可见调用数与槽位数不一致（压缩）时保守跳过。
- 失败、报错、取消的结果永不当成回答；`{ pending: true }` 的未回答结果永不当成回答。
- 审批只采纳 `allowed-once`，按 `approval/asked.id` 与 `approval/decided.id` 配对并用 `callId` + 工具名匹配；注入文案明确只覆盖当次调用。
- 回答 / 审批条目插在对应调用之后，最后一条消息（待审调用）保持最后且逐字节不变。
- 每条 Auto review 请求都会在消费流时懒读 Session（审批事件不在评审消息里，无法预筛）；有 `session.seq` 时用 `readEvents(fromSeq, toSeq)` 只读增量并缓存。
- `answers` / `approvals` 开关默认 `true`、可独立关闭；两个都关时不读 Session；`Config` 的默认值与设置页的 `configForms` 表单通过同一个 Host schema 校验。
- 会话不存在、读取抛错 / 返回非数组、重新分发失败时原样返回未修补请求（fail open）。
- 优先 `readEvents()`（0.3 异步 API），只有同步 `snapshotEvents()` 的宿主也能工作。
- 监听器以 `{ global: true, prepend: true }` 注册，改写不会让其它 `llm/stream` 监听器被包裹两次。
- `debug: true` 才把最终评审上下文快照交给 `logger.info`；默认不输出，开启后含完整用户文本。
- 设置页注册 `settings.section`（`id: auto-review-ask-user-context`，order 60）和 `settings.section.icon`；只通过 `ctx.configForms` 的 `include:auto-review-ask-user-context` 表单读写，不在浏览器里存设置。

## 改动清单

1. 先改 `answers.js` / `index.js`，再改测试。
2. 同步更新 `README.md` 与 `README.en.md`：徽章、功能表、版本与兼容性、真机验证、安全边界、roadmap 必须一致。
3. 增删随包发布的文件时同步 `package.json` 的 `files`；CI 会拒绝意外的 pack 清单。
4. 包名三处一致：`package.json.name`、`cordis.patch.yml` 行 `name:`、profile 依赖名；不要加 `private: true`、`@local/` 前缀或与行不一致的名称。
5. `locale/*.json` 的 `meta.detail` 必须恰好只有一张功能图（当前指向 `docs/DETAIL*.md` + `docs/preview.svg`）；`scripts/validate.mjs` 会拒绝其它形态。
6. 版本声明见 [`releasing.md`](releasing.md)；`engines.dsh` 只在重新核对 DSH 源码后更新。

## 代码风格

- 纯 ESM JavaScript，无分号、2 空格缩进、单引号；导出的函数与非显然的内部逻辑要有 JSDoc。
- 逻辑优先写成 `answers.js` 里的小纯函数，不要把逻辑堆进监听器。
- 注释解释「为什么」（机制、契约、失败模式），不解释「做了什么」。
- 工作流文件用中文注释与步骤名；README 用 emoji 分节与表格，`README.md` 为主、`README.en.md` 镜像。
