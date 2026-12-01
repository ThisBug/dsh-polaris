---
name: northstar
version: 1.0.0
description: >
  北极星台账的**可移植版**：用纯 node 脚本读写同一个 ledger.json，做目标 / 红线 /
  任务台账 / 偏离记录，并把当前项目的红线注入到对话里。

  **必须使用本 skill 的场景**：DSH 插件（dsh-polaris）没有加载、或在别的 AI 工具
  （Claude Code / Cursor / Codex / 纯命令行）里也要沿用同一套台账；或用户说
  "看台账"、"登记进台账"、"回写状态"、"记一条偏离"、"这个项目的红线是什么"、
  "把北极星装上"、"换个机器也想用"。

  English: "northstar ledger", "read the plan ledger", "log a deviation",
  "what are this project's red lines", "portable task ledger".

  与插件的差别：插件能自动注入系统提示、有悬浮窗、有工具函数；本 skill 只有
  **命令行 + 约定**，但零依赖、跨工具、跨机器，且读写的是**同一个文件**，
  两边数据完全互通。
metadata:
  homepage: "https://github.com/ThisBug/dsh-polaris"
  requires:
    bins: ["node"]
---

# northstar —— 可移植的北极星台账

## 它是什么

一份**跟着项目走的约束文件**，解决三件事：

| 问题 | 台账怎么解决 |
|---|---|
| 目标漂移（做着做着去做没人要求的东西） | 目标写在 `northStar` 字段，每次开工先读 |
| 红线被踩（说好不许用 SQL 造数据，转头就用了） | `redLines` 逐条列出，动手前核对 |
| 进度失忆 / 假交付 | `ledger` 带状态机，回写 `done` 必须填 `result` |

数据就一个 JSON 文件，默认 `~/.dsh/northstar/ledger.json`，按**项目绝对路径**分键。
和 DSH 插件（dsh-polaris）**读写同一个文件**，装了插件也能用这个 skill，反之亦然。

## 最快用法

```bash
P=~/.agents/skills/northstar/scripts/northstar.cjs

node $P status                 # 看目标 / 红线 / 进度 / 进行中（默认当前目录作为项目）
node $P status --ws D:/Work/x  # 指定项目
node $P status --json          # 给程序用
```

输出长这样：

```
# 北极星 · D:/Work/demo

**目标**：把「项目管理」模块 12 个页面逐张审阅，产出问题清单

**红线**：
- R1 不允许用 SQL / 脚本 / 业务接口造业务单据
- R2 不允许新建计划文档；要做的事只能登记进台账

**进度**：3/8 完成（doing 2，blocked 0）

**进行中**：
- P03 主流程截图审阅
```

## 完整命令

| 命令 | 作用 | 必填参数 |
|---|---|---|
| `status` | 读目标 / 红线 / 进度 / 进行中 / 待办 | — |
| `list` | 列台账，可 `--status doing` 过滤 | — |
| `add` | 登记新任务 | `--title --source --detail` |
| `update` | 改状态 / 回写结果 | `--id`；转 `done/blocked/void` 必填 `--result` |
| `deviate` | 记一条偏离，可 `--id` 连带作废台账项 | `--what` |
| `resolve-dev` | 把某条偏离标记为已处理 | `--at`（时间戳） |
| `goal` | 改目标 / 加红线 / 恢复默认红线 | — |
| `red` | 红线增删改 | `--op add\|update\|delete --id` |
| `pause` / `resume` | 暂停 / 恢复该项目的红线注入 | — |
| `tail` | 看最近 N 条操作流水 | `--n` |

示例：

```bash
# 登记
node $P add --id P05 --title "异常与空态审阅" --source "用户指令" \
  --detail "断网/空数据/超长文本/权限不足时的表现，验收：每种情况有明确提示且不白屏"

# 开工
node $P update --id P05 --status doing

# 收工（终态必须带 result，否则拒绝）
node $P update --id P05 --status done --result "6 种情况都验过，2 处问题已登记 P06" --evidence "docs/p05/"

# 踩红线
node $P deviate --what "为省时间用脚本插了测试数据" --red R1

# 加一条红线
node $P goal --add-red "R4: 不允许跳过登录页取证"

# 换个项目
node $P status --ws D:/Work/another-project
```

## 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `NORTHSTAR_FILE` | `~/.dsh/northstar/ledger.json` | 台账文件路径 |
| `NORTHSTAR_WS` | 当前工作目录 | 项目路径（也是台账分区 key） |

`--ws` 优先级高于 `NORTHSTAR_WS`。

## 约定（照做就不会跑偏）

1. **开工先 `status`**：读红线与进行中项，复述本轮做哪一项再动手；
2. **不在台账就先 `add`**：`title + source + status + detail` 四个必填，缺一个直接被拒；
3. **收工必回写**：`update --status done --result "…"`，不填 `result` 会被拒绝——这是防假交付的最后一道；
4. **踩红线立刻 `deviate`**：写清"做了什么偏离 + 关联哪条红线"，不要自己合理化；
5. **每轮回复三段**：① 本轮对应台账哪一项 ② 产出与证据 ③ 自检（红线是否触发、台账是否已更新）。

## 与 DSH 插件的关系

| | 插件 dsh-polaris | 本 skill |
|---|---|---|
| 系统提示自动注入 | ✅ 有 | ❌ 需要自己每轮跑 `status` |
| 红线随对话送达 | ✅ 自动 | ⚠️ 靠约定：每轮开工先跑 `status` |
| 悬浮窗 / 网页看板 | ✅ 有 | ❌ 无 |
| 工具函数（`northstar_*`） | ✅ 有 | ❌ 用 CLI 代替 |
| 依赖 | DSH + cordis 配置 | **只要 node** |
| 换机器 / 换 AI 工具 | 需重装插件 | 拷目录即可 |

**同一个 ledger.json**：插件里登记的项，CLI 能看到；CLI 改的状态，悬浮窗刷新后也能看到。

## 排错

| 现象 | 原因 / 处理 |
|---|---|
| `ERROR: 已存在 P05（…）` | id 撞了，换一个 id，或先 `update` 它 |
| `ERROR: 收尾回写（status=done）必须填 --result` | 这是设计如此，补上结果备注 |
| `ERROR: 该台账项已作废（void）` | 确需重开，加 `--reopen` |
| 看不到别的项目的台账 | 台账按绝对路径分区，用 `--ws` 指定 |
| 中文乱码 | Windows 终端切 UTF-8：`chcp 65001` |
| `node` 不是你要的版本 | 用 DSH 自带：`~/.dsh/dsh-runtimes/dsh-next-primary-runtime/dependencies/node/bin/node.exe` |

## 文件结构

```
~/.agents/skills/northstar/
├── SKILL.md              # 本文
└── scripts/northstar.cjs # 全部逻辑，单文件，无依赖
```
