# 发版细则

由根目录 [`AGENTS.md`](../../AGENTS.md) 路由。npm 发布走 Trusted Publishing（OIDC），不需要也不允许 `NPM_TOKEN`。

## 版本号规则

- `version` 只在 `package.json`；标签必须与它一致（`v<version>`），否则 `release.yml` / `publish.yml` 会失败。
- 每次发版同步更新：`package.json` 的 `version`、`CHANGELOG.md` 的 `## vX.Y.Z` 小节、两个 README 的 Version 徽章与首行 `**vX.Y.Z**`。
- `engines.dsh` 记录实际核对过的 DSH 范围（当前 `^0.3.0-rc.1 || ^0.4.0-rc.1`，已核对 `0.3.0-rc.1` → `0.3.0-rc.5` 与 `0.4.0-rc.1`，不包含 `0.4.0-alpha.*` 与 `0.5.0`）；只有重新核对 DSH 源码后才更新，且与版本号在同一次改动里完成。
- `npm run check` 会校验版本号说明与清单一致。

## 发版流程

```sh
# 1) 改 package.json 的 version，并在 CHANGELOG.md 写 ## vX.Y.Z 小节
# 2) 提交后打标签推送
git commit -am "chore(release): vX.Y.Z"
git tag vX.Y.Z
git push origin main --tags
```

推送标签后两个工作流并行：

- `release.yml`：测试闸门 → 版本 / 标签检查 → 从 CHANGELOG 提取该版本小节作为 Release 正文 → `npm pack` → 创建 / 更新 GitHub Release 并附 `.tgz`。
- `publish.yml`：同一套测试闸门 → 版本 / 标签检查 → 查询 npm（已存在则跳过）→ `npm publish --provenance --access public`（OIDC，自动生成 provenance）。
- 手动运行 `Publish` 用于补发，目标版本已存在时自动跳过；手动运行 `Release` 不勾 `make_release` 时只产出 Actions 产物。

## Release Notes

- GitHub Release 正文来自 `CHANGELOG.md` 对应 `## vX.Y.Z` 小节，按**新增 / 修复 / 优化 / 测试**分节，写详细一点。
- 缺少该小节或小节为空时，`release.yml` 会失败。

## npm 与插件市场

- 一次性前置（npm 包 Settings → Trusted publishing）：仓库 + 工作流文件名 `publish.yml`，并允许 `npm publish`；如果填了 Environment，工作流要补同名 `environment:`。
- 发布后核对：`npm view dsh-auto-review-ask-user-context dist-tags.latest dist.tarball` 与 provenance attestations。
- 插件市场收录、镜像同步与备选分发方式：见 [`PUBLISHING.md`](../../PUBLISHING.md)。
