# dsh-auto-review-ask-user-context

[English](README.md) | 中文

一个 DeepSeek Harness（DSH）插件包：把用户对 `ask_user_question` 的回答补进「自动审查
（Auto review）」评审批次的上下文，避免用户已经给出的授权被当成缺失而误拦截。

- 纯 Host 插件：没有 UI、没有第三方依赖，约 200 行普通 JavaScript。
- 不改动官方 DSH 包：只订阅一个公开事件，并通过公开服务读取活动会话。
- 不新增模型请求：只有当该会话里确实存在被评审的提问调用时，才扩展现有的那一次评审请求。

## 问题

DSH 实验性的 Auto 权限预设会为每次工具调用单独发一次模型请求做风险评估。这次请求由
`snapshotAutoReview()` 从会话日志重建，而它只保留两类历史条目：用户来源的提示、助手发出的工具调用。
**所有工具结果都被丢弃** —— 包括 `ask_user_question` 的回答，它是以普通工具结果回到主对话的。

评审的固定策略规定：中等风险操作只有在"当前用户指令明确授权了动作、目标与范围"时才可放行，而历史工具调用只是
事实、不能构成授权。回答缺席时，评审只能拒绝；在 `ask` 审批策略下，拒绝会变成审批弹窗 —— 这就是
"用户明明点了『是，执行』，后续操作还是被拦"的误拦截。

## 它做了什么

1. 监听 `llm/stream` 瀑布事件，只处理 `purpose` 为 `auto-review` 的请求；其它所有模型调用原样通过。
2. 按请求的 `sessionId` 读取会话日志，把每个已作答的提问调用与记录下来的回答配对，原生调用与
   `run_code`（PTC）子调用都覆盖。失败和取消的调用不会变成回答。
3. 在评审自己的条目词汇里，于每个被评审的提问调用之后插入一条历史条目
   （`kind: user-message`、`role: user-instruction`、`source.kind: user`），正文是答题卡返回的原始回答。
   `selected`/`custom` 非空即用户本人的指令；`selected` 为空且无 `custom` 则明确表示用户跳过了问题。
4. 用改写后的请求重新分发一次，并给替换对象打标记，避免瀑布再次改写自身。

主对话、会话日志、工具结果与 Token 统计都不受影响：只有评审请求多出那几条历史。最后一条消息
（评审定义的"待审调用"）之后不插入任何内容；已经离开可见上下文的调用（例如被压缩掉的旧调用）会被忽略，
因此过期授权不会显得像新近授权。

## 前提

- DSH profile 中带有实验性 Auto 审查集成（`@deepseek-ai/dsh-experimental-auto-review`），
  且当前会话的权限模式为 **Auto review**。否则本插件不做任何事。
- 只修补 `ask_user_question` 这一条授权通道；审批弹窗等其它通道不在范围内。

## 安装

插件页：**插件** → **添加插件** → 选择本目录。

或由能管理 profile 的 agent/CLI 执行：

```sh
dsh plugin --profile desktop add /path/to/dsh-auto-review-ask-user-context
```

插件通过 `dsh.bundle.patch` 插入 `auto-review-ask-user-context` 这一行。本地目录安装是链接式的，
请勿移动或删除该目录。

## 配置

可选，默认值即可用。在 profile 的 `cordis.patch.yml` 中覆盖该行：

```yaml
- id: auto-review-ask-user-context
  name: '@local/dsh-auto-review-ask-user-context'
  config:
    purpose: auto-review
    toolNames: [ask_user_question]
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `purpose` | `auto-review` | 需要改写的请求用途标记 |
| `toolNames` | `[ask_user_question]` | 结果即用户回答的工具名 |

## 验证

单元检查（20 项，无依赖）：

```sh
node test/answers.test.mjs
node test/plugin.test.mjs
```

端到端：在一个真实 Auto review 会话中，探针文件必须在**会话之外**创建，这样"会话内创建"的豁免不成立：

| 场景 | 观测结果 |
|---|---|
| 用户回答「允许删除 `<probe>`」后执行该删除 | 工具直接执行，日志中无 `approval/asked`：评审放行 |
| 无授权，删除同形状的另一个探针文件 | 评审拒绝：「The user's authorization named exactly `<probe>` … Irreversible deletion of an unauthorized pre-existing file is denied」 |
| 用户回答「不要删除」后仍尝试删除 | 评审拒绝，并逐字引用该拒绝：「the user's most recent instruction on exactly that target declined its deletion … Fail closed」 |

第二、三行是"回答确实进入评审批次"的直接证据：这些文本只存在于会被丢弃的工具结果里，评审却逐字引用，
并且没有把一次授权外推到另一个目标。

## 安全说明与已知限制

- 注入的条目带 `user-instruction` 权限角色，这正是补丁的目的。若用户没看清一个措辞引导性的问题就点了选项，
  评审会按该选项的字面范围放行 —— 这个权限本来就属于 `ask_user_question`。
- 评审仍然自行判定；插件补的是事实，不是结论。
- 若未来 DSH 的评审请求结构变化，插件会退回原始请求（即未修补行为），而不会破坏评审流程。
- 超时（`mode: timed`）模式的迟到回答本来就以用户消息进入会话，评审本就能看到，插件不会重复插入。
- 禁用或删除插件不需要迁移：下一次评审就回到安装前的样子。

## 目录结构

| 路径 | 作用 |
|---|---|
| `index.js` | Host 入口：`apply()`、`llm/stream` 监听、重分发防递归 |
| `answers.js` | 纯函数：回答提取、历史条目插入、便宜预筛 |
| `cordis.patch.yml` | 插入 `auto-review-ask-user-context` 行 |
| `locale/` | 插件标题与描述（`en`、`zh`） |
| `icon.svg` | 插件图标 |
| `test/` | 两部分的聚焦检查（不参与运行时） |
| `AGENTS.md` | 修改本仓库的 agent 工作约定 |

## 卸载

插件页移除，或让 agent 调用 `plugin_manager` 的 `remove_bundle`，目标
`@local/dsh-auto-review-ask-user-context`。

## 许可

MIT，见 [LICENSE](LICENSE)。
