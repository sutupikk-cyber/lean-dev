# 项目研发管家 · Lean Dev（v3.9.2）

> 面向 **Antigravity × Orca × Codex × DeepSeek Harness** 的多 Agent 省额开发工作流插件与运行期护栏套件。

> **跨平台验收透明声明**：本项目当前**仅在 Windows（PowerShell 5.1 + Node.js）完成实机验收通过**。`codex-review.mjs` 与 `packages/dsh-runtime-guard` 已完成代码级跨平台适配，**macOS / Linux 处于征集社区实机验证与 PR 共创阶段**，欢迎通过 Issue 或 PR 认领测试！

---

## 五角色闭环分层配模

告别「一个满血模型包打天下、聊久了上下文塞爆、上线后日常工具改崩源码」的老路——把研发拆成五个固定角色，最贵的模型只留给最关键的那一步：

| 角色 / 阶段 | 模型 / 工具 | 职责边界 |
|---|---|---|
| **规划师（总分流 + 总规划）**（窗口 1） | `Gemini 4 Neon (XHigh)`（`gemini-4-neon` + `xhigh`） | 拆解需求、两步互斥分流、摘要摸底、写含不可破坏清单的硬规格计划（或直修要点）；**绝不写业务源码** |
| **审查员（独立只读外审）**（嵌在窗口 1） | `Codex gpt-6.3-astra`（`high`，默认 2 轮） | 对照仓库真实源码只读把关 4 类硬阻塞与不可破坏清单（无算术打分），高危或 2 轮僵住经批准升档最高 5 轮 |
| **现场主管（编程监理）**（窗口 2 规划端） | `Orchestrator (Neon)` 内 `Neon (High)`（`gemini-pro-orchestrator-neon`，禁 `--effort`） | 接过审方案锚点或直修要点，仅出 `<= 15` 行极简指针放行施工、盯进度与卡壳救场；**禁重做分流、外审或重抄计划** |
| **施工员（一线施工主程）**（窗口 2 执行端 / 直跑） | `Gemini Helium`（`Orchestrator` 内执行端，或独立单模 `gemini-helium --effort high`） | 写业务代码、跑回归、隔离真样本与第一入口实测、DSH 运行与汇报走查及不可破坏清单终验并干净提交；机械改动可免监理单模直跑 |
| **操作员（日常业务运行）**（运行轨） | `DeepSeek Harness`（`DeepSeek V4.1 Flash`） | 按既有入口日常运行已交付项目产出结果；不改源码，遇缺陷停手记故障单交回开发轨 |

### 四字心法：审 · 换 · 验 · 分

- **审**：计划过完用户确认再送只读审查员把关，默认 **2 轮上限**（二审锁范围只查上轮硬伤修干净没有与新硬伤）；高危提前或两轮未过停轮询问批准后最多放宽到 **5 轮**。
- **换**：外审一过老窗口只落盘计划就收工，Orca 自动拉起**全新空白窗口**，由现场主管带施工员按计划落地，彻底摆脱旧上下文干扰。
- **验**：交付前守住三道关——全量离线回归 + 通用工作区洁净检查、隔离真实样本与第一入口实测、逐条对照「不可破坏清单（Invariants）」终验。
- **分**：需要长期日常运行的项目，上线后**开发轨与运行轨彻底两分家**——日常跑活交给便宜的操作员，受追踪源码受硬拦截保护，遇缺陷停手记单再开新窗修。

### 能力边界声明

这套工作流能帮你省额度、少踩坑、守住底线并减少来回切窗；**但它替代不了人的判断**——当任务卡在产品取舍、功能该堆还是该砍、方案该继续硬改还是推倒重来时，仍需要你亲自拍板。

---

## 目录结构

```text
lean-dev/
├── plugin.json                              # Antigravity 插件清单（仓根本身即合法插件根）
├── rules/AGENTS.md                          # 全局 5 条研发与沟通底线（v3.9）
├── skills/lean-dev/
│   ├── SKILL.md                             # 瘦身主流程（<= 85 行 / <= 10,000 B）+ 按需路由
│   ├── references/
│   │   ├── dsh-runtime-spec.md              # 按需参考：DSH 运行与汇报规范唯一真源
│   │   ├── prompts.md                       # 4 类硬阻塞 + 不可破坏清单对账审阅提示词
│   │   ├── stage1-review-and-handoff.md     # 按需参考：外审命令（项目优先定位）、停轮与 Orca 交棒
│   │   └── stage2-verification.md           # 按需参考：运行时防呆、洁净门禁、终验与 DSH 7 项走查
│   └── scripts/codex-review.mjs             # 跨平台 Codex CLI 只读外审包装脚本（check / plan）
├── scripts/
│   ├── install.ps1                          # Windows 一键安装（支持全局 / 项目双范围与覆盖保护）
│   ├── uninstall.ps1                        # Windows 安全卸载（校验插件身份，默认时间戳备份）
│   ├── doctor.mjs                           # 跨平台零依赖环境自检脚本
│   ├── check-public-safety.mjs              # 通用隐私脱敏门禁（支持发布前可选署名与黑名单校验）
│   └── run-all-tests.mjs                    # npm test 统一串行入口
├── packages/dsh-runtime-guard/              # DSH 运行期硬拦截 Cordis 插件（v0.2.0）
├── templates/                               # 通用脱敏模板（DSH 全局/项目规则、BUGS、补丁配置）
├── examples/sample-hard-spec-plan.md        # 脱敏精炼的 5 项硬规格计划书样例
├── tests/                                   # 插件契约与工具链离线回归测试
├── .github/                                 # Issue/PR 模板与三平台矩阵 CI
├── CHANGELOG.md                             # 版本演进记录（v3.7.0–v3.9.2）
├── CONTRIBUTING.md                          # 开源共创指南
└── LICENSE                                  # MIT License
```

---

## Windows 5 分钟快速上手

### 方式一：一键安装脚本（推荐）

先克隆仓库，再按需要选择**全局安装**或**项目级安装**（PowerShell 5.1 实测，安装器只复制运行时必需文件，覆盖前须显式传 `-Force` 并会自动备份）：

```powershell
git clone https://github.com/sutupikk-cyber/lean-dev.git
Set-Location '.\lean-dev'

# 全局安装到 %USERPROFILE%\.gemini\config\plugins\lean-dev
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\install.ps1 -Scope Global

# 或者仅安装到某个目标项目的 .agents\plugins\lean-dev
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\install.ps1 -Scope Project -ProjectDir '<your_project_dir>'
```

如需安全卸载（默认移至时间戳备份目录，不会直接永久销毁）：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\uninstall.ps1 -Scope Global
```

### 方式二：直接 `git clone` 作为插件目录

仓库根目录本身即是合法的 Antigravity 插件根，也可以直接克隆到 `%USERPROFILE%\.gemini\config\plugins\lean-dev` 或项目内的 `.agents\plugins\lean-dev`。

### 环境自检（`doctor`）

```powershell
Set-Location '<lean_dev_repo>'
node scripts/doctor.mjs
node scripts/doctor.mjs --project-dir '<your_project_dir>' --json
# 公开提 Issue 时建议加 --redact 隐藏本机家目录路径与原始登录状态文本
node scripts/doctor.mjs --project-dir '<your_project_dir>' --redact --json
```

`doctor` 会分别检查**必需项**（Node.js `>= 20`、Git、Codex CLI 探测/版本/登录态与 `CODEX_PLAN_MODEL` 缓存）与**可选项**（Antigravity 插件安装状态、Orca CLI、DSH CLI）。仅必需项缺失或失败时返回退出码 `1`，可选项缺失返回 `0`。

### 可选环境变量

| 环境变量 | 作用 | 默认行为 |
|---|---|---|
| `CODEX_PLAN_MODEL` | 覆盖 `codex-review.mjs` 默认外审模型 | `gpt-6.3-astra` |
| `CODEX_CLI_EXE` | 显式指定 Codex CLI 可执行文件路径（若无效不静默回退：`plan` 退出码 `2`、`check` 退出码 `1`） | 依次查 `PATH` → Windows Appx |
| `CODEX_WINDOWS_SANDBOX` | Windows 下 Codex 只读沙箱模式（仅允许 `unelevated` 或 `elevated`，非法值退出码 `2`） | `unelevated` |
| `CODEX_EXE_CACHE_FILE` | 显式 opt-in 指定 Codex CLI 探测缓存文件路径（默认**不**读写系统共享临时目录） | 关闭缓存 |
| `DSH_RUNTIME_GUARD` | 设为 `0` 时临时旁路 `dsh-runtime-guard` 运行期护栏（紧急排障用） | 启用 |
| `REQUIRE_DSH_INTEGRATION` | 设为 `1` 时强制要求 `test:dsh-integration` 实测命中本机 DSH，否则退 `1` | 未装 DSH 时跳过退 `0` |

---

## 常用命令（Windows PowerShell 5.1）

外审脚本采用**「项目级安装优先、全局安装回退」**定位顺序，确保项目内安装的新版副本不会被全局旧版覆盖：

```powershell
Set-Location '<project_root>'
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$projectCodexReview = Join-Path (Get-Location) '.agents\plugins\lean-dev\skills\lean-dev\scripts\codex-review.mjs'
$globalCodexReview  = Join-Path $env:USERPROFILE '.gemini\config\plugins\lean-dev\skills\lean-dev\scripts\codex-review.mjs'
$codexReview = if (Test-Path -LiteralPath $projectCodexReview -PathType Leaf) { $projectCodexReview } elseif (Test-Path -LiteralPath $globalCodexReview -PathType Leaf) { $globalCodexReview } else { throw '未找到 lean-dev 的 codex-review.mjs，请先运行 scripts/install.ps1 完成安装。' }

# 1. 环境自检（检查 codex 可执行文件、版本与登录态）
node $codexReview check

# 2. Stage 1 同模式计划把关（默认 gpt-6.3-astra / high / 2 轮；直传硬规格方案文本免落盘乒乓）
@'
<完整硬规格方案文本（含不可破坏清单）>
'@ | node $codexReview plan --repo '<project_root>' --task plan --round 1 --plan-stdin

# 3. 复审（Round 2 闭环验证，传 --resume <thread_id>；高危提前或 2 轮僵住经用户批准升档加 --max-rounds 5 沿用原 thread_id 续审）
@'
<修订后完整硬规格方案文本>
'@ | node $codexReview plan --repo '<project_root>' --task plan --round 2 --resume <thread_id> --plan-stdin

# 4a. 默认带监理交棒 Orchestrator (Neon) 执行 Stage 2（严禁传 --effort；执行端为 Gemini Helium）
orca agent launch --agent antigravity --model gemini-pro-orchestrator-neon --worktree current --prompt "按 lean-dev v3.9 Stage 2（Orchestrator 模式）执行 <PLAN.md 或 TASKS.md#xxx>（含不可破坏清单锚点）：Neon (High) 仅读该方案锚点输出<=15行极简指针放行（禁重做分流/外审/重抄计划）；Helium 执行端串行写码、定向测试并干净提交，通过全量离线回归 + 通用工作区洁净检查 + 隔离真样本/第一入口实测 + DSH 运行与汇报走查 + 不可破坏清单终验后用大白话直接交付。" --json

# 4b. 逐行确定/零不确定性的机械改动免监理单模直跑 Gemini Helium (High) 执行 Stage 2
orca agent launch --agent antigravity --model gemini-helium --effort high --worktree current --prompt "按 lean-dev v3.9 Stage 2（单模直跑模式）执行 <PLAN.md 或 TASKS.md#xxx>（含不可破坏清单锚点）：仅读该方案锚点与当步涉及代码，照单写码、定向测试并干净提交，通过全量离线回归 + 通用工作区洁净检查 + 隔离真样本/第一入口实测 + DSH 运行与汇报走查 + 不可破坏清单终验后用大白话直接交付；遇计划外硬伤或清单冲突直接停手汇报。" --json
```

### Stage 2 窗口 2 极简交棒指针示例（`<= 15` 行）

- **正式立项（主计划 `PLAN.md` 或增量 `TASKS.md#phase-2`）**：
  ```text
  方案锚点：TASKS.md#phase-2（本轮增量定稿；严禁改读残留旧 PLAN.md）
  不可破坏清单锚点：TASKS.md#invariants（交付前须逐条终验，发现冲突立即停手回传）
  首步：先只读核对 src/api.ts 与 tests/api.test.ts，按 TASKS.md#phase-2 契约落地改动。
  红线回传：需改公共接口契约、违反不可破坏清单、测试连续两次失败或发现环境假设不符时停手回传 Neon (High)。
  ```
- **轻快直修（无计划文件）**：
  ```text
  修复要点：按本次交棒要求修复 utils/date.ts 时区偏移（严禁引用仓库残留旧 PLAN.md）。
  验收口径：node --test tests/date.test.mjs 全绿。
  红线回传：需扩改其他模块或测试连续两次失败时停手回传 Neon (High)。
  ```

---

## 第 5 角色（DeepSeek Harness）与运行期硬拦截

若你交付的业务项目需要由 **DeepSeek Harness** 长期日常运行，可结合仓内两套资源防止便宜模型误改源码：

- **通用模板（`templates/`）**：去人格化的 DSH 全局规则模板（`dsh-global-agents.template.md`）、业务项目规则模板（`project-agents.template.md`）、脱敏问题台账模板（`bugs.template.md`）与挂载补丁模板（`cordis.patch.template.yml`）。
- **硬拦截插件（`packages/dsh-runtime-guard/`）**：零 `app.asar` 侵入的 Cordis `tools/pre-execute` 护栏插件，拦截 4 类高发翻车：① 含 `PRD.md`/`BUGS.md` 项目的受追踪源码改动；② 跨工作区写入；③ Windows PowerShell 5.1 顶层 `&&`/`||` 与多行 `python -c`（仅 Windows 默认开启）；④ 单会话临时 `.py` 脚本超限。详见 [packages/dsh-runtime-guard/README.md](packages/dsh-runtime-guard/README.md)。

---

## 开源共创认领清单

欢迎在 Issues 中认领或直接提 PR（详见 [CONTRIBUTING.md](CONTRIBUTING.md)）：

1. **macOS / Linux 实机验证与适配**：补全实测记录与 POSIX 安装脚本。
2. **更多外审 / 执行工具适配**：如 Claude Code、Cursor、Gemini CLI 等适配器。
3. **跨平台 CI 与异常边界单测**：增强空格路径、编码、不同 CLI 版本覆盖。
4. **中文模板与实战示例**：补充脱敏计划书样例、FAQ 与排坑案例。
5. **DSH 运行期护栏规则扩展**：提交可选拦截规则与零依赖单元测试。

## 本地测试与版本记录

- 运行全量离线测试与通用脱敏检查：`npm test`
- 单独运行插件/工具/护栏测试：`npm run test:plugin`、`npm run test:tooling`、`npm run test:guard`
- 可选运行本机 DSH 双轨集成测试：`REQUIRE_DSH_INTEGRATION=1 npm run test:dsh-integration`（Windows PS 5.1 用 `$env:REQUIRE_DSH_INTEGRATION='1'; npm run test:dsh-integration`）
- 版本演进见 [CHANGELOG.md](CHANGELOG.md)，示例硬规格计划见 [examples/sample-hard-spec-plan.md](examples/sample-hard-spec-plan.md)。

## 开源协议

[MIT License](LICENSE) © 2026 苏坡浩
