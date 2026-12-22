# Stage 1 外审与 Orca 单向交棒细则（按需参考）

> 本文件承接 `SKILL.md` Stage 1 第 3–4 步操作细则：仅在正式立项（去向 C）准备调 `codex-review.mjs` 外审、核对阻塞判据或执行 Orca 单向交棒时读取；不改变窗口 1 绝不写业务代码的第一闸门。

## 1. 同模式 Codex 只读把关命令（项目级安装优先，全局安装回退）

- 全程留在规划模式内执行，通过 `--plan-stdin` 直接传硬规格方案文本（含 `1–5` 条「不可破坏清单」），严禁为落盘 `PLAN.md` 在规划模型和执行模型之间反复切换。
- 严禁在 PowerShell 命令中使用 `&&` 或 `||`；执行前设置 `$OutputEncoding` 防止纯 ANSI 终端将中文传成问号。
- 外审脚本按「项目级安装优先、全局安装回退」定位，确保项目级安装或项目内新版副本不被全局旧版覆盖。
- 可选环境变量：`CODEX_PLAN_MODEL`（覆盖默认审阅模型 `gpt-6.3-astra`）、`CODEX_CLI_EXE`（显式指定 Codex CLI 可执行文件路径；无效时不静默回退，`plan` 退出码 `2`、`check` 退出码 `1`）、`CODEX_WINDOWS_SANDBOX`（Windows 下只读沙箱模式，默认 `unelevated`，仅允许 `unelevated` / `elevated`）、`CODEX_EXE_CACHE_FILE`（显式 opt-in 自定义缓存文件；默认不使用系统共享临时目录）。

### Windows PowerShell 5.1

```powershell
Set-Location '<project_root>'
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$projectCodexReview = Join-Path (Get-Location) '.agents\plugins\lean-dev\skills\lean-dev\scripts\codex-review.mjs'
$globalCodexReview  = Join-Path $env:USERPROFILE '.gemini\config\plugins\lean-dev\skills\lean-dev\scripts\codex-review.mjs'
$codexReview = if (Test-Path -LiteralPath $projectCodexReview -PathType Leaf) { $projectCodexReview } elseif (Test-Path -LiteralPath $globalCodexReview -PathType Leaf) { $globalCodexReview } else { throw '未找到 lean-dev 的 codex-review.mjs，请先运行 scripts/install.ps1 完成安装。' }

# 环境自检（确认 codex 可执行文件、版本与登录态）
node $codexReview check

# Round 1 同模式计划外审（默认 gpt-6.3-astra / high / --max-rounds 2）
@'
<完整硬规格方案文本（含 1–5 条不可破坏清单）>
'@ | node $codexReview plan --repo '<project_root>' --task plan --round 1 --max-rounds 2 --plan-stdin

# Round 2 闭环复审（沿用 Round 1 返回的 thread_id；高危提前或二轮僵住经用户明确批准升档时加 --max-rounds 5）
@'
<修订后完整硬规格方案文本>
'@ | node $codexReview plan --repo '<project_root>' --task plan --round 2 --resume <thread_id> --plan-stdin
```

### POSIX / Bash 对照片段（macOS / Linux，征集社区实机验证）

```bash
cd '<project_root>'
project_codex_review='./.agents/plugins/lean-dev/skills/lean-dev/scripts/codex-review.mjs'
global_codex_review="$HOME/.gemini/config/plugins/lean-dev/skills/lean-dev/scripts/codex-review.mjs"
if [ -f "$project_codex_review" ]; then
  codex_review="$project_codex_review"
elif [ -f "$global_codex_review" ]; then
  codex_review="$global_codex_review"
else
  echo "未找到 lean-dev 的 codex-review.mjs，请先完成项目级或全局安装。" >&2
  exit 1
fi

node "$codex_review" check
cat <<'EOF' | node "$codex_review" plan --repo '<project_root>' --task plan --round 1 --max-rounds 2 --plan-stdin
<完整硬规格方案文本（含 1–5 条不可破坏清单）>
EOF
```

- 升档续审（Round 3–5）：仅在高危提前定档或常规 2 轮僵住停轮并获用户明确批准后，沿用原 `--resume <thread_id>` 并传 `--max-rounds 5` 从第 3 轮继续，严禁未经批准自行加轮。

## 2. 统一无打分阻塞判据与 2/5 轮停轮规则

1. **4 类硬阻塞（无算术打分）**：① 已支持用户操作的主链路逻辑断裂或持久状态破损；② 现网损毁或真实 PII/凭据/密钥入库；③ 破坏既有公开接口、硬测试约束或 DSH 运行与汇报闭环契约；④ 回避真实样本 Top 产出质量缺陷。若计划违反自设「不可破坏清单（Invariants）」，须按其实际后果归入以上 4 类硬阻塞之一，禁止因措辞风格单开阻塞。
2. **每条阻塞须含 5 要素**：`File:Line` 证据 + 已支持的用户触发路径 + 违背的明确契约 + 可核验后果 + 最小改法方向（实现成本单独标注，不卡死经济安全方案）。纯“建议优化”或无关历史遗留问题只作非阻塞提示，不判 `REJECT`。
3. **复审收敛与到顶停轮**：Round `>= 2` 只核查上轮阻塞项是否闭环及是否引入新的 4 类硬阻塞，禁止新开非阻塞边角战场。达到对应上限（`2` 或 `5`）仍为 `REJECT` 时**强制停轮**，由规划端用大白话汇总分歧交用户拍板（常规 2 轮僵住时可说明是否建议升档至 5 轮，满 5 轮仍 `REJECT` 则强制终审停轮）。

## 3. 过审落盘后 Orca 单向交棒双命令模板

1. **仅落盘计划文档**：审阅 `APPROVE` 后仅切换一次进入执行，确认 `_reviews/` 已加入 `.gitignore`，将最终定稿一次性写入 `PLAN.md`（或增量更新 `PRD.md` / `TASKS.md` 并记章节锚点），**绝不修改业务源码**。
2. **按施工复杂度二选一拉起全新空白窗口 2**（默认带监理交棒 `Orchestrator (Neon)`，执行端已实测为 `Gemini Helium`；逐行确定、零不确定性的机械落地可用单模 `Gemini Helium (High)`。交棒消息必须写死本轮实际落盘路径、章节锚点及「不可破坏清单」锚点；对 `gemini-pro-orchestrator-neon` **严禁传 `--effort`**）：

```powershell
Set-Location '<project_root>'

# 3a. 默认带监理交棒 Orchestrator (Neon)（严禁传 --effort；执行端为 Gemini Helium）
orca agent launch --agent antigravity --model gemini-pro-orchestrator-neon --worktree current --prompt "按 lean-dev v3.9 Stage 2（Orchestrator 模式）执行<本轮实际落盘的过审方案路径及章节，如 PLAN.md 或 TASKS.md#xxx>（不可破坏清单见该方案对应章节）：Neon (High) 仅读该方案锚点直接输出<=15行极简指针放行（严禁重做分流、严禁外审、严禁重抄计划、严禁改读残留旧 PLAN.md）；Helium 执行端串行写业务代码、定向测试并干净提交，通过全量离线回归 + 通用工作区洁净检查 + 隔离真样本/第一入口实测 + DSH 运行与汇报走查 + 不可破坏清单终验后用大白话直接交付。" --json

# 3b. 免监理直跑交棒单模型 Gemini Helium (High)（逐行确定、零不确定性的机械落地）
orca agent launch --agent antigravity --model gemini-helium --effort high --worktree current --prompt "按 lean-dev v3.9 Stage 2（单模直跑模式）执行<本轮实际落盘的过审方案路径及章节，如 PLAN.md 或 TASKS.md#xxx>（不可破坏清单见该方案对应章节）：仅读该方案锚点与当步涉及代码，照单写码、定向测试并干净提交，通过全量离线回归 + 通用工作区洁净检查 + 隔离真样本/第一入口实测 + DSH 运行与汇报走查 + 不可破坏清单终验后用大白话直接交付；遇计划外硬伤或清单冲突直接停手汇报。" --json

# 3c. 如需独立分支隔离开发（示例：默认 Orchestrator，严禁传 --effort；改用单模直跑时传 --model gemini-helium --effort high）
orca worktree create --name <task-name> --no-parent --agent antigravity --model gemini-pro-orchestrator-neon --prompt "按 lean-dev v3.9 Stage 2（Orchestrator 模式）执行<本轮实际落盘的过审方案路径及章节>（不可破坏清单见该方案对应章节）：..." --json
```

3. **去向 B（轻快直修）与无 Orca 环境回退**：
   - 去向 B 在窗口 1 交棒时，直接把修复要点与验收口径写入 `--prompt`，**明确禁止引用仓库里可能残留的历史旧 `PLAN.md`**；
   - 若当前环境未运行 Orca，直接向用户输出上述选型建议、本轮过审方案路径及章节锚点（或直修要点），提示新开空白窗口起步。

## 4. 交棒防呆与收工铁律

- **Orca CLI 变量**：在 Orca 会话内若存在 `$env:ORCA_CLI_COMMAND`，优先用 `& $env:ORCA_CLI_COMMAND ...` 替代裸 `orca`。
- **单向送达回执**：仅检查返回 JSON 中 `prompt.outcome` 为 `journaled` 或 `handed-to-terminal` 即确认送达并向用户汇报新窗口句柄；**单向交棒严禁使用 `orchestration task-create` 或 `check --wait`**。
- **断线重放防撞车**：若启动命令回复丢失或超时，**严禁重跑新的 `orca agent launch`**（防止拉起两个 Stage 2 窗口同时改代码），必须使用报错返回的 `--retry-launch <operationId>` 在原目录重放或先查窗口状态。
- **窗口 1 立刻收工**：确认送达后窗口 1 立即结束本轮任务，禁止轮询等待，禁止在窗口 1 继续执行 Stage 2。

## 5. 跨范围删目录 5 项活跃度核查与防误删红线

1. **核查时点**：凡拟删除超出初始任务范围的文件夹或仓库，必须在**询问用户或写入方案前**先完成以下全部 5 项核查，严禁先定“删除”方案或查出风险后隐瞒不报。
2. **5 项必查清单**：
   - ① **最近修改时间**：目标目录及内含关键文件的近期变更记录；
   - ② **未提交改动**：目标仓库工作区与暂存区是否存在未提交修改或未跟踪文件；
   - ③ **未推送提交**：本地分支是否存在尚未推送到远端的提交或无上游分支的本地提交；
   - ④ **Orca 近期活跃会话**：Orca 中是否存在仍关联该路径的活跃或近期对话窗口；
   - ⑤ **周边活跃项目引用**：全局规则、护栏配置、工具注册表、脚本或兄弟仓库文档是否仍引用该目录。
3. **置顶披露与单独二次确认**：命中上述 5 项中任一活跃信号（**哪怕 Git 工作区干净，只要存在 Orca 活跃会话或周边项目引用亦属活跃目录**），必须置顶红灯披露风险细节并做**单独二次确认**，严禁与废弃旧目录打包混问。
4. **默认冷归档 / 系统回收站，禁未经专项确认直接永久销毁**：清理目录或仓库默认移入**冷归档**目录或**系统回收站**；严禁对含未提交/未推送改动、命中活跃信号或跨范围目录未经用户专项确认直接跳过回收站永久销毁（如 `shutil.rmtree`、`Remove-Item -Recurse -Force`）。

## 6. 摸底基线测试与重型环境装机核对清单（v3.9 新增）

- **6.1 原有测试基线前置核对**：凡 Stage 2 交付判据要求全量回归 `0 failed` 的仓库，Stage 1 摸底须先只读/隔离跑一遍既有核心测试（如 `npm test`、`pytest`、`node --test`），如实登记当前基线结果；若原仓已有历史失败项，必须在计划里明确处置策略（纳入本轮顺手修复，或明确划界豁免并在验收中单列），避免施工尾声撞既有红灯被迫折返审批。
- **6.2 重型环境 / GPU / Python 装机专项核对**（仅当正式立项任务包含编写/改造独立装机脚本、项目内 Python 虚拟环境、CUDA/PyTorch 轮子或大模型权重下载时必查；一次性手装环境仍归 Step 0 去向 A）：
  - ① PyPI 基础依赖与 CUDA/GPU 专用轮子分源下载（避免传递依赖全绑单一海外专用索引）；
  - ② 国内镜像源与 `NO_PROXY`/代理分流策略；
  - ③ 大包超时与并发参数（如 `UV_HTTP_TIMEOUT`、`UV_CONCURRENT_DOWNLOADS`）；
  - ④ 临时目录（工作区内非点号忽略目录，如 `work/_tmp`，避开 `.runtime/tmp` 等 `.` 开头目录防本地静态服务器 403）与第三方缓存环境变量（`MODELSCOPE_CACHE`、`HF_HOME`、`HUGGINGFACE_HUB_CACHE`、`TORCH_HOME`、`XDG_CACHE_HOME`、`UV_CACHE_DIR` 等按实际依赖列明）全隔离。
