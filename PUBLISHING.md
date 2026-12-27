# 让 dshmarket / 插件市场收录，并发布 npm 包

本文记录**已查证**的公开规则与步骤（查证日期 2026-12-07），只讲本仓库怎么落地。上游规则会变，以社区仓库的 `contributing.md` 与官方插件索引文档为准。

## 结论先行

| 渠道 | 入口 | 谁在收 | 本仓库状态 |
|---|---|---|---|
| **dshmarket（社区可视化市场）** | [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) 仓库 `data/plugins/<owner>__<repo>.yml` | 社区维护者审核 PR | 条目已备好：`market/Yuyuano__dsh-auto-review-ask-user-context.yml`，**仓库年龄门槛已满足，可直接提交** |
| 官网 <https://awesome-dsh-plugin.com/> | 同上，同一天生成 `plugins.json` | 同上 | 同上 |
| **npm 包**（可选，推荐） | `publish.yml` → npm Trusted Publishing（OIDC） | npm registry | 包名 `dsh-auto-review-ask-user-context`，`0.1.0` / `0.2.0` 已发布；`0.2.1` 起推 `v*` 标签自动发布 |
| DSH 官方「发现」页（自定义索引） | 任意静态托管的 index JSON（format 1） | 用户自己添加索引源 | 未生成（可选，适合私有分发） |
| `dsh-market` 源码仓库 | — | **不收插件**：它的目录读的是 awesome 站点 | 不用管 |

> 关键点：**`dshmarket` 本身不收稿**。它的目录写死读 `https://awesome-dsh-plugin.com/plugins.json`，那份 JSON 由 `awesome-dsh-plugin` 仓库的 `data/plugins/*.yml` 生成。所以「上架」= 往那个仓库提一个 PR。

## 路线 A：提交市场条目（必做）

一个 PR 只加**一个文件**，文件名由 `url` 推出，内容如下（本仓库已备好在 `market/` 下，直接复制过去即可）：

```yaml
url: https://github.com/Yuyuano/dsh-auto-review-ask-user-context
name: Yuyuano/dsh-auto-review-ask-user-context
category: security
description:
  en: "Adds the user's ask_user_question answers to the DeepSeek Harness Auto review reviewer context, so an authorization the user already gave is not denied as missing."
  zh: "把用户对 ask_user_question 的回答补进 DeepSeek Harness 自动审查评审批次的上下文，避免用户已给出的授权被误判为缺失而拦截操作。"
```

要点与门槛（CI 自动检查的在前）：

| 规则 | 本仓库 |
|---|---|
| 文件名 = `owner__repo.yml` | ✅ `Yuyuano__dsh-auto-review-ask-user-context.yml` |
| `url` 是 `https://github.com/owner/repo` | ✅ |
| `category` 属于固定清单（`security` / `dev` / `tools` / `ui` …） | ✅ `security`（权限与授权审查） |
| `description.en` 必须有、单行、以句号结尾、不含营销词 | ✅ |
| `icon` / `tarball` 若出现必须是 GitHub 托管的位图 / `.tgz` | 暂不写（icon 可选，缺省回退作者头像） |
| `package.json` 声明 `dsh.bundle`（只声明 `dsh.client` 会被拒） | ✅ `dsh.bundle.patch` |
| 仓库创建满 **1 天** | ✅ 创建于 2026-12-07 06:01 UTC，门槛早已满足 |
| 仓库有 `dsh-plugin` topic | ✅ 已添加 |
| 单 PR 最多 3 条；条目里**不能**手写 `npm:` 字段 | ✅ 只加 1 条 |

PR 描述建议一句话说明「补的是 Auto review 评审上下文，属于 DSH 官方实验性权限预设的补丁」，并附上 `npm test` / `npm run check` 的绿结果。CI 过了之后由维护者人工读代码合并；合并后市场与站点自动重建。

## 路线 B：发布 npm 包（可选，但推荐）

发 npm 的价值：市场一键安装走预构建包，**免 `allowBuilds` 构建授权**，并能在市场展示下载量。收录本身不依赖 npm。

当前状态与剩余步骤：

| 项 | 状态 |
|---|---|
| 包名 `dsh-auto-review-ask-user-context`（无 scope，与仓库同名） | ✅ 已改：`package.json.name`、`cordis.patch.yml` 行 `name:` 一致，本机已按新名重装 |
| `private: true` | ✅ 已移除（遵循 AGENTS.md 的发布约束） |
| `repository` 指回本仓库 | ✅ `git+https://github.com/Yuyuano/dsh-auto-review-ask-user-context.git` |
| 发布凭据 | ✅ 已切到 **npm Trusted Publishing（OIDC）**：`publish.yml` 用 `id-token: write` 换短期凭证，仓库不保存 `NPM_TOKEN` |
| 发布 | ✅ `0.1.0`（2026-12-08，手动）、`0.2.0`（2026-12-14，staged 后手动批准）、`0.2.1`（首个 OIDC 自动发布）均已发布到 npm 官方源 |
| 发布后验证 | ✅ 官方源 `dist-tags.latest`、`dist.tarball` 可下载、tarball 文件与本地 `shasum` 一致；✅ 淘宝镜像已同步；✅ `0.2.1` 起由 `publish.yml` 自动发布并生成 provenance |
| 下一个版本 | 自动：改 `version` + CHANGELOG（新增 / 修复 / 优化 / 测试分节，会作为 Release Notes）→ 提交 → 推 `v*` 标签 → `release.yml` 建 Release、`publish.yml` 发布 npm（重复版本自动跳过） |

> 发布前确认 `engines.dsh` 写的是实际核对过的 DSH 范围（当前 `^0.3.0-rc.1 || ^0.4.0-rc.1`，已核对 `0.3.0-rc.1` → `0.3.0-rc.5` 与 `0.4.0-rc.1`，不包含 `0.4.0-alpha.*` 与 `0.5.0`），并保证 `package.json`、两个 README 的版本说明与 `CHANGELOG.md` 一致——`npm run check` 会校验这些。

### 自动发布：GitHub Actions + npm Trusted Publishing（OIDC，当前方式）

仓库里的 [`.github/workflows/publish.yml`](.github/workflows/publish.yml) 在以下时机发布：

- 推送 `v*` 标签（本仓库的发版方式）；
- 在 GitHub 页面手动发布 Release（`release.yml` 用 `GITHUB_TOKEN` 创建的 Release 不会触发新工作流，自动发布靠标签触发）；
- Actions 页面手动运行 `Publish`（补发 / 修复）。

工作流先跑语法闸门、`scripts/validate.mjs` 与 47 项测试，再校验标签与 `package.json` 版本一致；目标版本已存在于 npm 时直接跳过。发布命令是 `npm publish --provenance --access public`，npm CLI 会自动检测 GitHub Actions 的 OIDC 环境并用短期凭证完成认证——**不需要 `NPM_TOKEN`，也不需要交互式 2FA**，同时自动生成 provenance 来源证明。

**一次性配置（在 npmjs.com 上，不在仓库里）**：包的 **Settings → Trusted publishing** → GitHub Actions，填：

| 字段 | 值 |
|---|---|
| Organization or user | `Yuyuano` |
| Repository | `dsh-auto-review-ask-user-context` |
| Workflow filename | `publish.yml`（只填文件名，含 `.yml`；必须与仓库内文件名完全一致） |
| Environment | 留空，除非你确实配置了 GitHub Environment（那就要在 `publish.yml` 里加同名 `environment:`） |

动作权限：**必须允许 `npm publish`**。2026-09-03 之后新建的配置默认只允许 `npm stage publish`，需要在配置里勾选直接发布；否则工作流会收到 403（错误大意是该 trusted publisher 不允许直接发布）。

**发布后验证**：

```bash
npm view dsh-auto-review-ask-user-context dist-tags.latest dist.tarball --registry=https://registry.npmjs.org
# provenance 证明（npm 页面也会显示 "Provenance"）
curl -s https://registry.npmjs.org/-/npm/v1/attestations/dsh-auto-review-ask-user-context@<version> | head
```

**排障**：

| 现象 | 处理 |
|---|---|
| `403` / not authorized to publish | npm 的 Trusted publisher 没允许 `npm publish`，去 Settings 勾选直接发布 |
| OIDC 身份不匹配 | 核对 npm 上填的仓库名与工作流文件名是否与 `.github/workflows/publish.yml` 完全一致（大小写敏感） |
| 配置填了 Environment 但工作流没写 | 在 `publish.yml` 的 job 上补 `environment: <名称>` |
| `npm version too old` | 工作流用 Node 24（npm 11），OIDC 要求 npm ≥ 11.5.1、Node ≥ 22.14 |
| 手动发布 Release 没有触发 | 这是 GitHub 的限制：`GITHUB_TOKEN` 创建的 Release 不会触发新工作流；看标签触发的 `Publish` 运行记录即可 |

### 历史：手动 / token 发布的 2FA 要求（已被 OIDC 取代）

npm 从注册表层面要求：**创建与发布包必须完成 2FA 挑战，或使用勾选了 Bypass 2FA 的 granular token**（[官方文档](https://docs.npmjs.com/requiring-2fa-for-package-publishing-and-settings-modification)）。因此：

- **关掉账号 2FA 并不能免除发布门槛**，只会让"2FA 挑战"这条路断掉，只剩 bypass token；
- 本机账号没有可用的 TOTP 认证器（npm 也不再接受新的 TOTP 配置），最终是用网页生成的 **Granular Access Token（Read and write + Bypass 2FA）** 配合一次性环境变量完成发布：

```powershell
$env:NODE_AUTH_TOKEN = "<token>"          # 只在该进程有效，不写入 ~/.npmrc
npm publish --registry=https://registry.npmjs.org
Remove-Item Env:NODE_AUTH_TOKEN
```

- 2026-08 起 Bypass 2FA 不再覆盖"账号身份/治理类"操作（如创建 token 本身可能仍要一次交互式 2FA）；
- npm 计划 **2027-01 移除 bypass token 直发**，因此本仓库已改用 **OIDC 受信任发布**（不需要任何 token）；上面的手动流程只在 OIDC 不可用时作为兜底。

历史手动发布命令（发布只能到官方源，镜像只读）：

```sh
# 登录必须显式带 --registry：登录不走 publishConfig，本机默认源是淘宝镜像
npm login --registry https://registry.npmjs.org

# 发布目标已由 package.json 的 publishConfig.registry 固定为官方源，
# 仍建议显式带参数，双保险（无 scope 包不需要 --access public）
npm publish --registry https://registry.npmjs.org

# 发布后核对产物，别只看 npm publish 的提示
npm view dsh-auto-review-ask-user-context dist-tags.latest dist.tarball --registry https://registry.npmjs.org
dsh plugin --profile <干净 profile> add dsh-auto-review-ask-user-context
```

> `registry.npmjs.org` 是 npm **官方源**，`registry.npmmirror.com` 才是淘宝/阿里的**只读镜像**（旧域名 `registry.npm.taobao.org`）。镜像不接收发布，只按约 10 分钟频率从官方源单向同步；所以「上传到镜像」这条路不存在，发布只能发到官方源，镜像随后自动跟上。手动触发镜像同步：<https://npmmirror.com/sync/dsh-auto-review-ask-user-context>，或 `curl -X PUT https://registry.npmmirror.com/dsh-auto-review-ask-user-context/sync`（返回 `{"ok":true,"id":…,"state":"waiting"}`，可用 id 查状态）。

改名会牵动已安装的插件：`package.json.name`、`cordis.patch.yml` 的 `name:`、profile 依赖名三者必须一致。本机已按「移除旧 bundle → 用同一目录重新安装」完成切换；换机器或换 profile 时按同样顺序处理。

`repository` 字段必须指回本仓库（已是 `git+https://github.com/Yuyuano/dsh-auto-review-ask-user-context.git`），市场才会把 npm 包与条目关联；条目里不用、也不能手写 `npm:` 字段。

## 路线 C：不发 npm 时，用 GitHub Release 的预构建包

`ci.yml` / `release.yml` 已经会把 `npm pack` 的产物挂到 Release。条目里加一行即可让市场优先展示预构建包：

```yaml
tarball: https://github.com/Yuyuano/dsh-auto-review-ask-user-context/releases/download/v0.2.1/dsh-auto-review-ask-user-context-0.2.1.tgz
```

注意 `latest/download/` 只解析 `latest`、文件名照字面取：资产名带版本号时会在下次发版后 404。要么用固定 tag（如上），要么让资产名不带版本号。

## 路线 D：自建插件索引（可选）

不想走社区目录、或只想私下分发时，可以自己生成一个 index JSON（format 1，DSH 官方文档「插件索引」）放到任意静态主机，用户在 **发现** 页添加索引源即可。DSH 只校验格式，不校验条目声明；索引是第三方内容，用户会看到来源。最小结构：

```json
{
  "format": 1,
  "title": { "en": "Yuyuano plugins", "zh": "遇缘的插件" },
  "plugins": [
    {
      "name": "dsh-auto-review-ask-user-context",
      "title": { "en": "Auto review user answers", "zh": "自动审查用户答复" },
      "description": { "en": "…" , "zh": "…" },
      "icon": "icons/auto-review.svg",
      "author": "Yuyuano",
      "versions": [
        { "version": "0.2.1", "source": { "kind": "npm", "name": "dsh-auto-review-ask-user-context" } }
      ]
    }
  ]
}
```

索引与 `icons/` 目录并排发布；相对 `icon` 按索引 URL 解析，绝对 icon URL 必须是 `https:`。

## 检查清单（提 PR 前逐条核对）

- [ ] `npm test` 与 `npm run check` 全绿
- [ ] 仓库 `dsh-plugin` topic 已加
- [ ] 仓库创建满 1 天
- [ ] 条目文件只有上述 5 个字段，无注释、无 `npm:` 字段
- [ ] `description.en` 单行、句号结尾、与代码行为一致（不要写未实现的命令或 API）
- [ ] 若要发 npm：包名已定、`private` 已去掉、`repository` 指回本仓库、发布后 `dist-tags.latest` 与 tarball 都能取到
- [ ] `engines.dsh` 与 README「版本与兼容性」里写的 DSH 范围一致，且 `npm run check` 通过
