# 开发细则

由根目录 [`AGENTS.md`](../../AGENTS.md) 路由。改这个仓库前先读它的 Global Guardrails。

## 目录结构

| 路径 | 职责 |
|---|---|
| `index.js` | Host 入口：`apply()`、同步 `llm/stream` 预筛、惰性异步 Session 读取、`WeakSet` 重分发防递归 |
| `answers.js` | 纯函数：`collectAnswers`、`injectAnswers`、`carriesQuestionCall`、`callKey`、`isPendingOutcome` |
| `cordis.patch.yml` | 插入 `auto-review-ask-user-context` 行 |
| `locale/en.json`、`locale/zh.json` | 插件页 `meta.title` / `meta.description` |
| `icon.svg` | 插件图标 |
| `test/answers.test.mjs`、`test/plugin.test.mjs` | 零依赖检查，无测试框架 |
| `scripts/validate.mjs` | 零依赖包自检（清单、版本声明、patch、locale、图标、导入白名单、OIDC 工作流、脱敏） |
| `.github/workflows/ci.yml` | 语法闸门 → 自检 → pack 清单 → Node 24/26 测试矩阵 |
| `.github/workflows/release.yml` | `v*` 标签 → 测试闸门 → 版本 / 标签检查 → 提取 CHANGELOG 小节 → `npm pack` → GitHub Release |
| `.github/workflows/publish.yml` | `v*` 标签 / published Release / 手动 → 测试闸门 → 版本 / 标签检查 → 已发布则跳过 → OIDC `npm publish` |
| `README.md` / `README.en.md` | 中文（主）/ 英文文档 |
| `CHANGELOG.md` | 版本历史；每个版本必须有条目 |
| `PUBLISHING.md` | npm Trusted Publishing、插件市场收录规则 |
| `market/` | 投稿到 awesome-dsh-plugin 的条目暂存，不进入 npm 包 |

## 测试保护的不变量

- 原生 `ask_user_question` 回答按原始 logged arguments 字符串配对；PTC 子调用按评审看到的格式化 JSON 配对。
- 失败、报错、取消的结果永不当成回答。
- timed `ask_user_question` 的 `{ pending: true }` 超时结果永不当成回答。
- 同一问题问两次时按顺序配对。
- 回答条目插在对应调用之后，最后一条消息（待审调用）保持最后且逐字节不变。
- 评审请求里没有提问调用时完全不读 Session 日志。
- 会话不存在、读取抛错、重新分发失败时原样返回未修补请求（fail open）。
- 优先 `readEvents()`（0.3 异步 API），只有同步 `snapshotEvents()` 的宿主也能工作。
- 监听器以 `{ global: true, prepend: true }` 注册，改写不会让其它 `llm/stream` 监听器被包裹两次。

## 改动清单

1. 先改 `answers.js` / `index.js`，再改测试。
2. 同步更新 `README.md` 与 `README.en.md`：徽章、功能表、版本与兼容性、真机验证、roadmap 必须一致。
3. 增删随包发布的文件时同步 `package.json` 的 `files`；CI 会拒绝意外的 pack 清单。
4. 包名三处一致：`package.json.name`、`cordis.patch.yml` 行 `name:`、profile 依赖名；不要加 `private: true`、`@local/` 前缀或与行不一致的名称。
5. 不要给 `locale/*.json` 加 `meta.detail`，除非它恰好只有一张功能图；`scripts/validate.mjs` 会拒绝其它形态，插件页会回退到 README。
6. 版本声明见 [`releasing.md`](releasing.md)；`engines.dsh` 只在重新核对 DSH 源码后更新。

## 代码风格

- 纯 ESM JavaScript，无分号、2 空格缩进、单引号；导出的函数与非显然的内部逻辑要有 JSDoc。
- 逻辑优先写成 `answers.js` 里的小纯函数，不要把逻辑堆进监听器。
- 注释解释「为什么」（机制、契约、失败模式），不解释「做了什么」。
- 工作流文件用中文注释与步骤名；README 用 emoji 分节与表格，`README.md` 为主、`README.en.md` 镜像。
