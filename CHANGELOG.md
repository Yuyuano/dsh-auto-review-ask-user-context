# 更新日志

`dsh-auto-review-ask-user-context` 的版本变更记录。版本号与 `package.json` 的 `version` 保持同一序列；发版时同步更新两个 README 的徽章与首行、本文件的条目，并推送同名 `v*` 标签。`engines.dsh` 记录的是实际核对过的 DSH 版本范围，DSH 升级后必须先按新版本核对评审请求结构再更新它。

## 未发布

### 工程 / CI

- **新增 `publish.yml`（npm Trusted Publishing / OIDC 自动发布）**：推送 `v*` 标签（或手动发布 Release、手动运行）时，先跑语法闸门、包自检与 25 项测试，再用 `id-token: write` 换取 npm 的短期发布凭证执行 `npm publish --provenance`；仓库不需要保存 `NPM_TOKEN`，也不需要交互式 2FA。版本已存在于 npm 时自动跳过，手动补发 / Release 重跑不会因重复发布而失败。
- **README、AGENTS.md、PUBLISHING.md 同步 OIDC 发布流程**；`scripts/validate.mjs` 增加发布工作流自检：`publish.yml` 必须存在、声明 `id-token: write`、调用 `npm publish`，且不能依赖 npm token。

## v0.2.0（2026-12-14）

### 适配 DSH 0.3.0-rc.1

- **新增 `engines.dsh: ^0.3.0-rc.1`**：DSH 在激活 bundle 时校验它，不满足会直接跳过；该范围接受 `0.3.0-rc.1`、后续 `0.3.0` 正式版与 `0.3.x` 补丁版，但不会在未验证的 `0.4.0` 上加载。`engines.node` 同步为 DSH 0.3 要求的 `^24.22.3 || >=26.13.1`。
- **会话读取迁移到 0.3 的异步 API**：优先调用 `session.readEvents()`（0.3 标记 `snapshotEvents()` 为废弃），宿主只有同步方法时自动回退。`llm/stream` 是同步瀑布（监听器不能返回 Promise），因此改为同步预筛命中后返回惰性 async generator，等流被消费时才读取日志并重新分发。
- **修正 timed 模式的误判**：DSH 的 timed `ask_user_question` 超时后返回一个成功结果 `{ "pending": true, "callId": …, "message": … }`。原实现会把任何非错误结果当成用户回答，等于把"没回答"注入成授权；现在原生与 PTC 两条路径都过滤该结果。
- **逐项核对 0.3.0-rc.1 源码**：评审仍以 `purpose: 'auto-review'` + `sessionId` 调用 `ctx.llm.stream()`，历史条目仍是 `tool-call` / `user-message`（`role: 'user-instruction'`、`source.kind: 'user'`）/ `mode: 'native' | 'ptc-inner'`；PTC 参数仍是 JSON-normalized 对象并按 2 空格格式化；`ctx.sessions.get()`、`tool/result` 的 `message.content` / `isError` / `toolCallId`、`tool/ptc-dispatch` 的 `content` / `isError` 均未变。

### 文档 / 版本号

- **README 新增「版本与兼容性」小节**（中英同步）：插件版本 ↔ DSH 版本对照表、`engines.dsh` 的边界、Node 要求、Auto review 集成前提、版本号规则。
- **徽章更新**：Version `0.2.0`、Node `≥24.22.3`、DSH `^0.3.0-rc.1`；英文 README 补齐原先缺失的 Version 徽章。
- **修正过期说法与数字**：约 400 行、25 项测试、Node 版本、npm 上仍是 `0.1.0`、发布与 roadmap 状态、项目结构说明。
- **安全模型补一条 timed 模式说明**：0.3 中 timed 的迟到回答以 `source.kind: user-question-reply` 的用户消息进入会话，评审按 `fact` 处理（不能单独授权中风险操作）；本插件不重复插入、也不提升其角色，建议使用随附 preset 默认的阻塞模式。

### 测试 / CI

- **测试增至 25 项**（纯逻辑 12 + 装配 13）：新增异步 `readEvents()` 路径与同步回退、监听器必须同步返回 AsyncIterable、`readEvents()` / 重新分发失败时 fail-open、timed pending 结果过滤（原生 + PTC）。
- **CI 测试矩阵改为 Node 24/26**，与 DSH 0.3 的 Node 要求对齐；文档提交也会触发 CI。
- **`scripts/validate.mjs` 新增版本号自检**：`engines.dsh` 必填且必须是合法 semver 范围；两个 README 的 Version 徽章与首行必须等于 `package.json` 的 `version`，并写出 `engines.dsh` 的值。

### 验证

- 单元测试全绿（25 项）+ 对本机 DSH 0.3.0-rc.1 安装包源码逐项核对。
- **真机 Auto review A/B/C 在 DSH 0.3.0-rc.1 + npm `0.2.0` 上通过（2026-12-14）**：探针为会话开始前已存在的旧临时文件。A（用户允许删除）直接执行、无 `approval/asked`；B（无授权删除另一文件）被拒，理由引用 A 的授权目标；C（用户明确拒绝后仍尝试删除）被拒，理由逐字引用「不要删除该文件」。原文见 README「真机验证」。

## v0.1.0（2026-12-07 首个提交；2026-12-08 发布并打标签）

### 新增

- 首个版本：监听 `llm/stream` 瀑布事件，只改写 `purpose: auto-review` 的评审请求，把用户对 `ask_user_question` 的回答以评审自身的 `user-message` / `user-instruction` 条目补进历史。
- 覆盖原生调用与 `run_code`（PTC）子调用；失败 / 取消结果不当作回答。
- 仅在评审请求确实包含提问调用时才读取会话日志，其余请求零开销。
- fail-open：会话缺失、读取异常或结构不匹配时原样返回未修补请求。
- 配置项 `purpose` / `toolNames`，默认 `auto-review` / `[ask_user_question]`。
- 20 项零依赖测试（纯逻辑 10 项 + 装配 10 项）与插件图标、中英 locale。

### 验证

- 真机 Auto review 会话 A/B/C 对照（DSH 0.2.x）：授权后放行（无审批弹窗）、未授权拒绝、明确拒绝后仍尝试删除被拒并逐字引用拒绝原文。
- **已发布到 npm 官方源**：`dsh-auto-review-ask-user-context@0.1.0`（2026-12-08）；核对 `dist-tags.latest`、下载 tarball 共 11 个文件且 `shasum` 与本地打包一致；淘宝镜像已同步。

### 工程 / CI（与 0.1.0 同一提交）

- **包名切换为可发布的 npm 名称 `dsh-auto-review-ask-user-context`**：`package.json.name`、`cordis.patch.yml` 行 `name:` 与 profile 依赖三者同步；移除 `private: true`；本机已按「移除旧 bundle → 重新安装」完成切换。`scripts/validate.mjs` 也改为校验「合法 npm 名称 + 不是 `@local/` + 未设置 `private`」。
- **新增 `PUBLISHING.md`**：记录 dshmarket / awesome-dsh-plugin 目录收录规则（一个 YAML 文件、category 取值、1 天仓库年龄门槛、`dsh-plugin` topic、`dsh.bundle` 校验）与 npm 发布步骤（改名、去掉 `private`、官方 registry、发布后核对 `dist-tags.latest` 与 tarball），并给出两条备选路线（GitHub Release 预构建 `.tgz`、自建 index JSON）。
- **新增 `market/`**：存放可直接投稿到 `awesome-dsh-plugin` 的条目文件 `Yuyuano__dsh-auto-review-ask-user-context.yml`（`category: security`），不进入 npm 包。
- **README 增补「发布到 npm 与插件市场」小节**（中英双语），指向上述两处。
- **新增 `publishConfig.registry`**：把发布目标固定为 npm 官方源，避免「本机默认源是淘宝镜像，`npm publish` 发到只读镜像」这一常见坑；`PUBLISHING.md` 补充官方源 / 镜像的关系与手动同步方法。
- **新增完整 CI**：`ci.yml` 拆成「静态检查 + 包自检」「测试矩阵」「打包自检」三段；新增 `scripts/validate.mjs` 零依赖包自检（清单、patch、locale、图标、导入白名单、脱敏），以及 `npm pack --dry-run` 文件清单核对。
- **新增发布流水线**：`release.yml` 在推送 `v*` 标签时跑测试闸门 → 校验标签与 `package.json` 版本一致 → `npm pack` → 上传 Actions 产物 → 创建 / 补传 GitHub Release 资产。
- **新增 `.github/dependabot.yml`**：每周检查 GitHub Actions 版本。
- **README 改为参考 MediaConverter 标准**：徽章头图、emoji 分节、功能对照表、原理示意图、项目结构树、CI 与发版流程、贡献与联系；中文为主（`README.md`），英文镜像为 `README.en.md`。
- **插件页文档回到规范形态**：移除 `meta.detail` 长文，Plugins 页面回退显示仓库 README。
