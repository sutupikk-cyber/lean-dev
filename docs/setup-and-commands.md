# Lean Dev Setup, Architecture & Command Reference

[English README](../README.md) · [简体中文首页](../README.zh-CN.md)

This guide keeps the full operational details moved out of the landing page: the 5-role layered model split, 16-file runtime layout, Windows installer & diagnostics, environment variables, PowerShell 5.1 command reference, and optional DeepSeek Harness runtime guard.

---

## 1. 5-Role Layered Model Architecture（五角色闭环分层配模）

| Role / Stage | Default Model / Tool | Responsibility |
|---|---|---|
| **Planner / Triage**（规划师 · 窗口 1） | `Gemini 4 Neon (XHigh)`（Orca CLI 锁死传 `--model gemini-4-neon-xhigh` 且不传 `--effort`；普通开窗省参继承默认） | 核实场景和收益、分流、低风险直修或规划；未过审或无有效实施授权前不写业务源码；过审且满足轻窗 4 条件可按门禁就地收口，其余交棒窗口 2 |
| **Read-Only Reviewer**（审查员 · 嵌在窗口 1） | `Codex gpt-6.3-astra`（`high`，默认 2 轮 / 批准升档 5 轮） | `plan` 先查前提和简化路径，再审 4 类硬阻塞；去向 A 重大分叉支持 `ask`（无草案盲审）/ `review`（默认双向复核）/ `redteam`（点名强反方压测） |
| **Site Supervisor**（现场主管 · 窗口 2 规划端） | `Orchestrator (Neon)` 内 `Neon (High)`（`gemini-pro-orchestrator-neon`，禁 `--effort`） | 写前核最新授权和同仓状态，仅出 `<= 15` 行极简指针放行施工、盯进度与卡壳救场；禁重做分流、外审或重抄计划 |
| **Builder**（施工员 · 窗口 2 执行端 / 直跑） | `Gemini Helium`（`Orchestrator` 内执行端，或独立单模 `gemini-helium --effort high`） | 按实际维护收益选局部修改或重写，保护既有行为，过离线回归 + 真样本/入口实测 + 洁净门禁后干净提交；机械改动可单模直跑 |
| **Daily Operator**（操作员 · 运行轨） | `DeepSeek Harness`（`DeepSeek V4.1 Flash`） | 按既有入口日常运行已交付项目；不改源码，遇缺陷停手记脱敏故障单交回开发轨 |

### 四字心法：审 · 换 · 验 · 分

- **审（Review）**：先查是否值得改与简化路径，正式立项送只读审查员把关 4 类硬阻塞（默认 **2 轮**，批准升档 **5 轮**）；去向 A 高代价分叉支持单轮只读 `ask` / `review` / `redteam`。
- **换（Fresh Window）**：过审且授权覆盖终稿时，轻窗集中改动可本窗按验收门禁就地收口；复杂跨模块、重窗或需省高配额度时，经 Orca 拉起**全新空白窗口 2** 落地，彻底隔离旧上下文。
- **验（Verify）**：交付守住三道关——离线行为测试 + `git status -s` 通用洁净门禁、隔离真实样本与第一入口实测、高风险不变量逐条核验。
- **分（Separate Ops）**：长期日常运行的项目**开发轨与运行轨分家**——日常跑活交便宜操作员，受追踪源码受硬拦截保护，遇缺陷停手记单再交开发轨。

---

## 2. Directory Layout（16 个运行时插件文件 + 开源工具套件）

```text
lean-dev/
├── plugin.json                              # Antigravity 插件清单（仓根本身即合法插件根）
├── rules/AGENTS.md                          # 全局 5 条研发与沟通底线（v4.0，<= 3,000 B）
├── skills/lean-dev/
│   ├── SKILL.md                             # 总调度骨架与单向路由指针（<= 12,000 B）
│   ├── references/
│   │   ├── rewrite-architecture.md          # 结构取舍、插件自身 <= 5,000 Token 门禁、正向规则规范
│   │   ├── stage1-review.md                 # Stage 1 摸底、Codex 外审与去向 A 单轮审阅（项目优先定位）
│   │   ├── orca-handoff.md                  # §0 开窗三档选型、§1 核权/轻窗收口/交棒模板、§2 防呆
│   │   ├── stage2-verify.md                 # Stage 2 验收、测试分流、洁净门禁与真实入口实测
│   │   ├── safety-runtime.md                # 跨范围删目录 5 项核查与 6 类通用运行时防呆
│   │   ├── dsh-spec.md                      # 纯 DSH 日常运行仓专属规范与 7 项走查清单
│   │   └── prompts.md                       # plan / ask / review / redteam 外审提示词模板
│   └── scripts/
│       ├── codex-review.mjs                 # 跨平台薄 CLI 入口（check/plan/ask/review/redteam）
│       └── lib/                             # 模块化子库：codex-bin / git-guard / prompt-args / jsonl-verdict
├── docs/setup-and-commands.md               # 本手册（完整安装、配模、环境变量与命令参考）
├── assets/workflow-overview.svg             # 首页静态矢量流程图
├── scripts/                                 # install.ps1、uninstall.ps1、doctor.mjs、check-public-safety.mjs、run-all-tests.mjs
├── packages/dsh-runtime-guard/              # DSH 运行期硬拦截 Cordis 插件（v0.2.0）
├── templates/                               # 通用脱敏模板（DSH 全局/项目规则、BUGS、补丁配置）
├── examples/                                # 脱敏硬规格计划书样例与真实拦截案例
├── tests/                                   # 模块化插件契约、CLI 回归与工具链离线测试
└── .github/                                 # Issue/PR 模板与三平台矩阵 CI
```

---

## 3. Installation & Diagnostics

### 3.1 Universal Agent Skill (`npx skills add`)

```bash
npx skills add sutupikk-cyber/lean-dev
```

When installed as a standalone skill (outside Antigravity's plugin directories), `codex-review.mjs` lives inside the installed skill folder—by default `.agents/skills/lean-dev/scripts/codex-review.mjs` (or your client's skill directory). Verify it directly:

```bash
node .agents/skills/lean-dev/scripts/codex-review.mjs check
```

### 3.2 Windows Plugin Installer（推荐，已实机验收）

安装器只复制运行时必需文件，覆盖既有目录须显式传 `-Force` 并自动时间戳备份：

```powershell
git clone https://github.com/sutupikk-cyber/lean-dev.git
Set-Location '.\lean-dev'

# 全局安装到 %USERPROFILE%\.gemini\config\plugins\lean-dev
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\install.ps1 -Scope Global

# 或仅安装到目标项目的 .agents\plugins\lean-dev
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\install.ps1 -Scope Project -ProjectDir '<your_project_dir>'

# 安全卸载（默认移至时间戳备份目录，不直接永久删除）
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\uninstall.ps1 -Scope Global
```

也可直接 `git clone` 仓库到 `%USERPROFILE%\.gemini\config\plugins\lean-dev` 或 `.agents\plugins\lean-dev` 作为插件根。

### 3.3 Environment Self-Check（`doctor`）& Environment Variables

```powershell
Set-Location '<lean_dev_repo>'
node scripts/doctor.mjs
# 公开提 Issue 时建议加 --redact 隐藏家目录路径与原始登录状态
node scripts/doctor.mjs --project-dir '<your_project_dir>' --redact --json
```

| Environment Variable | Purpose | Default |
|---|---|---|
| `CODEX_PLAN_MODEL` | 覆盖 `codex-review.mjs` 默认外审模型 | `gpt-6.3-astra` |
| `CODEX_CLI_EXE` | 显式指定 Codex 可执行文件路径（无效不静默回退：`plan` 退 `2`、`check` 退 `1`） | `PATH` → Windows Appx |
| `CODEX_WINDOWS_SANDBOX` | Windows 只读沙箱模式（仅 `unelevated`/`elevated`，非法值退 `2`） | `unelevated` |
| `CODEX_EXE_CACHE_FILE` | 显式 opt-in 探测缓存路径（默认不读写系统共享临时目录） | 关闭缓存 |
| `DSH_RUNTIME_GUARD` | 设为 `0` 时临时旁路 `dsh-runtime-guard`（紧急排障） | 启用 |
| `REQUIRE_DSH_INTEGRATION` | 设为 `1` 时强制要求 `test:dsh-integration` 命中本机 DSH | 未装跳过退 `0` |

---

## 4. Command Reference（Windows PowerShell 5.1，项目级安装优先）

> POSIX / Bash snippets for macOS / Linux are available in [`skills/lean-dev/references/stage1-review.md`](../skills/lean-dev/references/stage1-review.md).

```powershell
Set-Location '<project_root>'
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$projectCodexReview = Join-Path (Get-Location) '.agents\plugins\lean-dev\skills\lean-dev\scripts\codex-review.mjs'
$globalCodexReview  = Join-Path $env:USERPROFILE '.gemini\config\plugins\lean-dev\skills\lean-dev\scripts\codex-review.mjs'
$codexReview = if (Test-Path -LiteralPath $projectCodexReview -PathType Leaf) { $projectCodexReview } elseif (Test-Path -LiteralPath $globalCodexReview -PathType Leaf) { $globalCodexReview } else { throw '未找到 lean-dev 的 codex-review.mjs，请先运行 scripts/install.ps1 完成安装。' }

# 1. 环境自检（检查 codex 可执行文件、版本与登录态）
node $codexReview check

# 2. Stage 1 计划外审与复审（默认 gpt-6.3-astra / high / 2 轮；高危或僵住经批准加 --max-rounds 5）
@'
<用户目标、最新更正、授权范围、成本取舍、完整方案与验收判据>
'@ | node $codexReview plan --repo '<project_root>' --task plan --round 1 --plan-stdin
@'
<修订后完整方案文本>
'@ | node $codexReview plan --repo '<project_root>' --task plan --round 2 --resume <thread_id> --plan-stdin

# 3a. 去向 A · 无草案盲审独立第二意见（隐藏主窗结论，无 VERDICT 行；非 Git 加 --skip-git-repo-check）
@'
原始问题：<接近用户原话的问题>
不可删需求与既定约束：<业务目标与限制>
待查本地路径：<仓库根与关键文件>
外部一手资料摘要：<已核对出处与参数；纯本机写“无外部未安装工具依赖”>
'@ | node $codexReview ask --repo '<project_root>' --brief-stdin

# 3b. 去向 A · 有草案默认双向实证复核（review）或用户点名强反方压测（redteam）
@'
<最新业务目标、决策草案、备选做法、真实路径与一手资料摘要>
'@ | node $codexReview review --repo '<project_root>' --draft-stdin

# 4a. 过审交棒窗口 2：默认带监理 Orchestrator (Neon)（严禁传 --effort；执行端 Gemini Helium）
orca agent launch --agent antigravity --model gemini-pro-orchestrator-neon --worktree current --prompt "按 lean-dev Stage 2 执行 <PLAN.md 或 TASKS.md#phase-2>。核对实施授权、范围、最新更正与同仓状态，冲突先停写回传。Neon (High) 仅出<=15行极简指针放行，Helium 按行为契约施工并依 stage2-verify.md 验收提交。" --json

# 4b. 过审交棒窗口 2：机械改动免监理单模直跑 Gemini Helium (High)
orca agent launch --agent antigravity --model gemini-helium --effort high --worktree current --prompt "按 lean-dev Stage 2 执行 <PLAN.md 或 TASKS.md#phase-2>。核对实施授权、范围、最新更正与同仓状态，按行为契约施工并依 stage2-verify.md 验收提交，遇契约冲突停手汇报。" --json
```

> 过审且同时满足轻窗集中 4 条件（见 [`skills/lean-dev/references/orca-handoff.md`](../skills/lean-dev/references/orca-handoff.md) §1）时，也可由窗口 1 按 `stage2-verify.md` 门禁就地收口。Stage 2 交棒指针示例（`<= 15` 行）：
>
> ```text
> 方案锚点：TASKS.md#phase-2（本轮唯一锚点；严禁改读残留旧 PLAN.md）
> 不可破坏清单：TASKS.md#invariants（交付前逐条核验，冲突立即停手回传）
> 授权依据与更正：<用户实施指令及来源、范围、排除项、最新更正、在途任务>
> 首步：写入或重启恢复前先核对最新授权与实际文件状态，冲突或不明暂停写入回传。
> 回传条件：需改公共接口契约、违反不可破坏清单、测试连续 2 次失败或环境假设不符时停手回传 Neon (High)。
> ```

---

## 5. Role 5 (DeepSeek Harness) & Local Verification Commands

- **通用模板（`templates/`）**：DSH 全局规则（`dsh-global-agents.template.md`）、业务项目规则（`project-agents.template.md`）、脱敏问题台账（`bugs.template.md`）与挂载补丁（`cordis.patch.template.yml`）。
- **硬拦截插件（`packages/dsh-runtime-guard/`）**：零 `app.asar` 侵入的 Cordis `tools/pre-execute` 护栏，拦截受追踪源码改动、跨工作区写入、Windows PS 5.1 `&&`/`||` 与多行 `python -c`、单会话临时 `.py` 超限。详见 [packages/dsh-runtime-guard/README.md](../packages/dsh-runtime-guard/README.md)。
- **离线测试与门禁命令**：
  - 全量：`npm test`
  - 分项：`npm run test:plugin`、`npm run test:tooling`、`npm run test:guard`、`npm run check:safety`
  - 本机 DSH 集成（可选）：`$env:REQUIRE_DSH_INTEGRATION='1'; npm run test:dsh-integration`
