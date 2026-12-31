# Orca 开窗与 Stage 2 单向交棒细则（唯一真源）

> **按需路由**：**§0** 适用于任意会话用 Orca 代开新对话前（仅读顶部即可）；**§1–§2** 适用于写入、交棒、重启与中断恢复。

## 0. Orca 代开 Antigravity 新对话三档选型（开窗前只读本节）

1. **按意图选型**：
   - **普通代开新对话 / 跨项目调研（用户未指定模型）**：**省略 `--model` 与 `--effort`**，仅传 `--agent antigravity`，继承 Orca 默认配置；
   - **明确锁死 `Gemini Neon (XHigh)`**：因 Orca `1.4.319`/`1.4.320` CLI 静态白名单漏配 `xhigh`，传 `--model gemini-4-neon --effort xhigh` 会被拒收，须改为 **`--model gemini-4-neon-xhigh` 且不传 `--effort`**。**删除触发条件**：Orca 上游修复 `--effort xhigh` 白名单后移除本条绕行并恢复标准参数；
   - **窗口 2 施工交棒**：按 §1 双轨模板（默认 `gemini-pro-orchestrator-neon` 禁 `--effort`；机械改动单模 `gemini-helium --effort high`）。
2. **遇拒直报不降级**：指定模型/档位被拒或启动失败时，直接向用户汇报原始报错并停手，严禁擅自降级为 `--effort high`。

```powershell
$orca = if ($env:ORCA_CLI_COMMAND) { $env:ORCA_CLI_COMMAND } else { 'orca' }
# 0a. 普通代开新对话（省略 --model 与 --effort 继承默认）
& $orca agent launch --agent antigravity --worktree <selector> --prompt "<任务说明>" --json
# 0b. 明确锁死 Gemini Neon (XHigh)（传组合 ID 且不传 --effort）
& $orca agent launch --agent antigravity --model gemini-4-neon-xhigh --worktree <selector> --prompt "<任务说明>" --json
```

## 1. 写入和交棒前核权（Windows PowerShell 5.1）

1. **核最新授权**。APPROVE 是技术裁决；未过审或无覆盖终稿的有效实施授权前不写业务源码。研究、核查、仅要方案或已暂停时交付当前成果即止。正式计划按用户指定位置或现有主记录原位维护，无写盘授权在对话交付。明确授权实施且范围未变就继续。若最新意见改变范围或否定前提，先修订本轮依据，重新核对受影响部分。
2. **核在途工作**。规划窗交棒前、施工窗及就地收口/直修写入前、重启恢复时，分别核对授权来源、同仓活动与实际文件状态。曾启动后台任务、中断/重启恢复或状态不明时，同步调 `manage_task(list)` 实核本窗后台任务（不轻信上游口头已终止断言，仅清理确认属于本窗且无续跑价值的挂死任务）。窗口列表为空不能证明没有旧任务。出现同一目标并发写入、授权不清或状态冲突，先停本窗写入与交棒，核清后再续，保留其他任务及用户改动。旧计划、审批记录或“继续”都不扩权。
3. **过审后执行分流**：
   - **本窗就地收口**（须同时满足 4 条件）：① Codex 外审已 `APPROVE` 且有效实施授权覆盖终稿；② 改动边界清晰集中（非跨模块重写、非并行多窗、非重型调试/重盘/多图）；③ 当前窗口上下文仍轻；④ 同仓无并发写入冲突与意外脏改动。施工全遵 [stage2-verify.md](stage2-verify.md)；遇范围扩大、契约/不变量冲突或连续 2 轮未解立即停手切窗口 2 或回传。
   - **交棒空白窗口 2**（不满足上述任一条件、用户指定换窗或需省高配额度）：沿用下方双轨模板与并行分工。交棒窗口 2 时，写明可核实的用户指令及来源、范围、最新更正、排除项和已知在途工作；窗口 1 按授权落盘计划（确保 `_reviews/` 被忽略），窗口 2 写前核对交接与最新状态。未能查明的分歧回传，不自行关停其他窗口。
4. **仅限已授权的并行施工**。派工前在原交接中加一行 `各窗可写范围｜公共文件归属｜目标分支｜唯一合入窗`。每个公共文件指定一个写入窗。各窗只写认领范围，归属不清或重叠时先停写核实。公共接口需调整时先回传主施工窗，沿用原有的契约变更流程。
   主施工窗是目标分支的唯一合入窗。协作窗仅在获准的隔离分支提交，回传分支、提交号、验证结果和未测项。

```powershell
Set-Location '<project_root>'

# 3a. 默认带监理 Orchestrator (Neon)
orca agent launch --agent antigravity --model gemini-pro-orchestrator-neon --worktree current --prompt "按 lean-dev Stage 2 执行<方案路径与章节>。核对<实施授权来源、目标范围、最新更正、排除项、同仓状态，并行时附分工>，冲突或不明先暂停写入并回传。Neon (High) 给出<=15行指针，Helium 按行为契约施工并依 stage2-verify.md 验收提交。" --json

# 3b. 机械改动单模 Gemini Helium (High)
orca agent launch --agent antigravity --model gemini-helium --effort high --worktree current --prompt "按 lean-dev Stage 2 执行<方案路径与章节>。核对<实施授权来源、目标范围、最新更正、排除项、同仓状态，并行时附分工>，冲突或不明先暂停写入并回传。按行为契约施工并依 stage2-verify.md 验收提交。" --json

# 3c. 已获授权的独立分支隔离
orca worktree create --name <task-name> --no-parent --agent antigravity --model gemini-pro-orchestrator-neon --prompt "按 lean-dev Stage 2 执行<方案路径与章节>。先核对<实施授权来源、目标范围、最新更正、排除项、同仓状态，并行时附分工>，有疑问先停写回传。" --json
```

- **去向 B（轻快直修）**：本窗已读清上下文且范围明确时直接就地改完、跑定向测试并干净提交；仅在上下文已重或用户偏好新窗时交棒空白窗口 2，在 `--prompt` 同步上述授权、修复要点与定向验收口径，扩面先重新分流（勿引用旧 `PLAN.md`）。
- **无 Orca 环境回退**：直接输出选型建议、本轮方案路径及章节锚点（或直修要点），提示用户新开空白窗口起步。

## 2. 交棒防呆与收工铁律

- **Orca CLI 变量**：在 Orca 会话内存在 `$env:ORCA_CLI_COMMAND` 时，优先使用 `& $env:ORCA_CLI_COMMAND ...`。
- **单向送达回执**：仅确认返回 JSON 的 `prompt.outcome` 为 `journaled` 或 `handed-to-terminal` 即视为送达并汇报新窗口句柄；单向交棒严禁调用 `orchestration task-create` 或 `check --wait`。
- **断线重放防撞车**：启动回复丢失或超时时，严禁重跑新的 `orca agent launch`（防止拉起两个施工窗同时改码）；先查状态，核清授权与在途任务后如需重试，仅用原报错返回的 `--retry-launch <operationId>` 在原目录重放。
- **窗口 1 立刻收工**：确认交棒窗口 2 送达后窗口 1 立即结束，禁止轮询等待或继续执行 Stage 2。
- **超重老窗不代开新窗**：累计大量媒体明显卡慢或反复断流的老窗，改由外部手动新建空白窗口；老窗仅纯文字输出 `<= 10` 行交接要点（方案锚点与首步）。
