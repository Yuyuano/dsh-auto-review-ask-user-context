# 更新日志

`dsh-auto-review-ask-user-context` 的版本变更记录。版本号与 `package.json` 的 `version` 保持同一序列，发版时同步更新，并推送同名 `v*` 标签。

## 未发布

### 工程 / CI

- **包名切换为可发布的 npm 名称 `dsh-auto-review-ask-user-context`**：`package.json.name`、`cordis.patch.yml` 行 `name:` 与 profile 依赖三者同步；移除 `private: true`；本机已按「移除旧 bundle → 重新安装」完成切换。`scripts/validate.mjs` 也改为校验「合法 npm 名称 + 不是 `@local/` + 未设置 `private`」。
- **新增 `PUBLISHING.md`**：记录 dshmarket / awesome-dsh-plugin 目录收录规则（一个 YAML 文件、category 取值、1 天仓库年龄门槛、`dsh-plugin` topic、`dsh.bundle` 校验）与 npm 发布步骤（改名、去掉 `private`、官方 registry、发布后核对 `dist-tags.latest` 与 tarball），并给出两条备选路线（GitHub Release 预构建 `.tgz`、自建 index JSON）。
- **新增 `market/`**：存放可直接投稿到 `awesome-dsh-plugin` 的条目文件 `Yuyuano__dsh-auto-review-ask-user-context.yml`（`category: security`），不进入 npm 包。
- **README 增补「发布到 npm 与插件市场」小节**（中英双语），指向上述两处。
- **新增 `publishConfig.registry`**：把发布目标固定为 npm 官方源，避免「本机默认源是淘宝镜像，`npm publish` 发到只读镜像」这一常见坑；`PUBLISHING.md` 补充官方源 / 镜像的关系与手动同步方法。

- **新增完整 CI**：`ci.yml` 拆成「静态检查 + 包自检」「Node 20/22/24 测试矩阵」「打包自检」三段；新增 `scripts/validate.mjs` 零依赖包自检（清单、patch、locale、图标、导入白名单、脱敏），以及 `npm pack --dry-run` 文件清单核对。
- **新增发布流水线**：`release.yml` 在推送 `v*` 标签时跑测试闸门 → 校验标签与 `package.json` 版本一致 → `npm pack` → 上传 Actions 产物 → 创建 / 补传 GitHub Release 资产。
- **新增 `.github/dependabot.yml`**：每周检查 GitHub Actions 版本。
- **README 改为参考 MediaConverter 标准**：徽章头图、emoji 分节、功能对照表、原理示意图、项目结构树、CI 与发版流程、贡献与联系；中文为主（`README.md`），英文镜像为 `README.en.md`。
- **插件页文档回到规范形态**：移除 `meta.detail` 长文，Plugins 页面回退显示仓库 README。

## v0.1.0（2026-12-07）

### 新增

- 首个版本：监听 `llm/stream` 瀑布事件，只改写 `purpose: auto-review` 的评审请求，把用户对 `ask_user_question` 的回答以评审自身的 `user-message` / `user-instruction` 条目补进历史。
- 覆盖原生调用与 `run_code`（PTC）子调用；失败 / 取消结果不当作回答。
- 仅在评审请求确实包含提问调用时才读取会话日志，其余请求零开销。
- fail-open：会话缺失、读取异常或结构不匹配时原样返回未修补请求。
- 配置项 `purpose` / `toolNames`，默认 `auto-review` / `[ask_user_question]`。
- 20 项零依赖测试（纯逻辑 10 项 + 装配 10 项）与插件图标、中英 locale。

### 验证

- 真机 Auto review 会话 A/B/C 对照：授权后放行（无审批弹窗）、未授权拒绝、明确拒绝后仍尝试删除被拒并逐字引用拒绝原文。
- **已发布到 npm 官方源**：`dsh-auto-review-ask-user-context@0.1.0`（2026-12-08）；核对 `dist-tags.latest`、下载 tarball 共 11 个文件且 `shasum` 与本地打包一致；淘宝镜像已同步。
