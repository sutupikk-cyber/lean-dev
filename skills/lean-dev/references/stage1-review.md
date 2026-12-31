# Stage 1 摸底、Codex 外审与去向 A 单轮审阅细则（唯一真源）

> **适用范围**：§1–§3 服务于正式立项（去向 C）的 Stage 1 摸底与只读计划外审；§4 服务于不写代码的去向 A 重大开放决策单轮只读审阅。未过审或无有效实施授权前，窗口 1 不写业务源码。

---

## 1. 送审前摸底、入口盘点与黑盒探针

**先验证必要性**。将维修简报中的缺陷定性和指定修法作为线索。对照用户原话、已定边界和实际调用，按 [rewrite-architecture.md](rewrite-architecture.md) §1.1 检查已有能力和补救时机。简报把实现建议当成需求时，改写为用户可观察的结果和验收条件。保留用户明确指定的约束。只把有依据且在范围内的改造送审，全部撤下即可收工。

1. **原有测试基线核对**：交付判据要求全量回归 `0 failed` 时，Stage 1 先只读/隔离跑一遍原仓核心测试并登记基线结果；已有历史红灯须明确纳入本轮修复或划界单列。
2. **重型环境/装机核对（按需）**：仅当正式立项涉及装机脚本、虚拟环境、CUDA/PyTorch 或大模型下载时，核对 PyPI 与 CUDA 分源、镜像与 `NO_PROXY`/代理分流、大包超时并发参数（如 `UV_HTTP_TIMEOUT`）及缓存隔离（重盘归属隔离与结项收口见 [safety-runtime.md](safety-runtime.md) §2）。
3. **全入口/调用方盘点与反例**。送审前对拟改动的接口、状态字段、契约或开关，先全仓检索全部调用方、发送端/接收端成对链路、旧路线/遗留脚本与异常分支，核对是否被意外放宽、漏改或静默覆盖；复杂匹配或状态机再按需用只读内存探针复现原症状并对照正常样本。出现新反例时查触发条件、下游结果和防护成本；若依赖脱离实际的条件且不影响受支持行为，到此停止推演。
4. **高风险外部假设只读黑盒探针（按需）**：依赖未实测第三方 CLI 新版本、数据库模式、浏览器行为、系统权限或网络代理时，先于隔离目录跑 1 个最小只读黑盒探针，以磁盘落盘、日志、退出码或实态为准；探针证伪先改方向再送审。

---

## 2. 同模式 Codex 只读外审命令（项目级安装优先，全局安装回退）

全程留在规划模式通过 `--plan-stdin` 直接传方案正文，禁止为落盘乒乓切换模式；严禁使用 `&&`/`||`。可选环境变量：`CODEX_PLAN_MODEL`（覆盖默认模型 `gpt-6.3-astra`）、`CODEX_CLI_EXE`（显式指定 Codex 可执行文件路径；无效时不静默回退）、`CODEX_WINDOWS_SANDBOX`（Windows 只读沙箱模式，默认 `unelevated`，允许 `unelevated`/`elevated`）、`CODEX_EXE_CACHE_FILE`（显式 opt-in 缓存文件）。

### Windows PowerShell 5.1

```powershell
Set-Location '<project_root>'
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$projectCodexReview = Join-Path (Get-Location) '.agents\plugins\lean-dev\skills\lean-dev\scripts\codex-review.mjs'
$globalCodexReview  = Join-Path $env:USERPROFILE '.gemini\config\plugins\lean-dev\skills\lean-dev\scripts\codex-review.mjs'
$codexReview = if (Test-Path -LiteralPath $projectCodexReview -PathType Leaf) { $projectCodexReview } elseif (Test-Path -LiteralPath $globalCodexReview -PathType Leaf) { $globalCodexReview } else { throw '未找到 lean-dev 的 codex-review.mjs，请先运行 scripts/install.ps1 完成安装。' }

# 环境自检（检查 codex 可执行文件、版本与登录态）
node $codexReview check

# Round 1 同模式计划外审（默认 gpt-6.3-astra / high / --max-rounds 2）
@'
<原始目标与最新更正、实际影响和取舍、授权边界、完整方案及行为验收判据>
'@ | node $codexReview plan --repo '<project_root>' --task plan --round 1 --max-rounds 2 --plan-stdin

# Round 2 闭环复审（沿用 Round 1 返回的 thread_id；高危提前或僵住批准升档加 --max-rounds 5）
@'
<修订后完整硬规格方案文本>
'@ | node $codexReview plan --repo '<project_root>' --task plan --round 2 --resume <thread_id> --plan-stdin
```

### POSIX / Bash 对照片段（macOS / Linux，征集社区实机验证）

```bash
cd '<project_root>'
project_codex_review='./.agents/plugins/lean-dev/skills/lean-dev/scripts/codex-review.mjs'
global_codex_review="$HOME/.gemini/config/plugins/lean-dev/skills/lean-dev/scripts/codex-review.mjs"
codex_review=$( [ -f "$project_codex_review" ] && echo "$project_codex_review" || echo "$global_codex_review" )
node "$codex_review" check
cat <<'EOF' | node "$codex_review" plan --repo '<project_root>' --task plan --round 1 --max-rounds 2 --plan-stdin
<原始目标与最新更正、完整方案及行为验收判据>
EOF
```

- **两档轮数**：常规任务默认 `2` 轮；多模块架构重写、并发、持久状态或迁移等高危任务可经用户确认在首轮直选 `--max-rounds 5`。2 轮僵住停轮获用户明确批准后，沿用原 `--resume <thread_id>` 并加 `--max-rounds 5` 从第 3 轮续审，严禁擅自加轮。

---

## 3. 4 类硬阻塞、防腐化核查与复审收敛规则

审阅条件以 [prompts.md](prompts.md) 实际发送的 plan 块为准。默认 2 轮，经批准可升至 5 轮。

1. **主窗独立判断**。读 `_reviews/<archive_path>` 或用 `--full` 看完整意见。即使 APPROVE，也要撤下前提错误的改造。遇 REJECT，先区分用户要求、已支持的行为与规划方自加的保证，再核证据和实际损失。
2. **处理技术分歧**。阻塞成立就修订。审阅遗漏实际用法、已有保护或正常路径代价时，主窗引用调用、样本或测试反驳。先检查撤回新增机制能否恢复原约定，再考虑别的修法。保留已确认的功能、人工成果、安全和公开行为。只有已确认的高损缺陷才延查同源路径。
3. **沿原线程复核**。给出证据、修订方案和未变的验收条件。复审只看原阻塞与本轮修订新引入的硬伤。主窗不得自行改判放行。改变已确认的用法、费用或保护程度前，说明影响并取得同意。
4. **按裁决收口**。达上限仍 REJECT 时停审停工。主窗说明剩余技术阻塞、推荐修法及验证办法。只把未决业务取舍交给用户。若需加轮，按 §2 单独申请，批准加轮仅授权继续审阅。未过审或无有效实施授权前窗口 1 不写业务源码。通过后只交方案则到此结束；有效实施授权覆盖终稿时，按 [orca-handoff.md](orca-handoff.md) §1 判定轻窗就地收口或交棒空白窗口 2。

---

## 4. 去向 A 重大开放决策单轮只读审阅（按有无草案自然分流）

> 高代价分叉（换主力链、跨仓拆并等）或用户要求独立审阅时使用。提出删功能、撤提交或推翻现役方案前，主窗核实实际调用、人工/外部依赖、数据与回滚代价，主动调用一次独立复核。无证据可建议保持现状。已在同范围正式外审核过的决定直接复用，不叠加轮次。日常小修、普通问答无需送审。

1. **按「有无草案」三路自然分流（硬锁 1 轮、不生成 `PLAN.md`、不入 `_reviews/`）**：
   - **无草案 · 盲审独立第二意见（`ask`）**：早期开放问题、路线发散或排障初诊（尚未形成具体方案或对比表）。**严禁把主窗结论或倾向写进简报**；简报须含 4 项最低要素：① 接近原话的原始问题；② 不可删原需求与既定硬约束；③ 待查本地路径；④ 主窗提前查好的外部一手资料摘要（纯本机决策写“无外部未安装工具依赖”）。无 `VERDICT:` 裁决行。
   - **有草案 · 默认双向实证复核（`review`）**：已形成决策草案、数据对比表或用户要审主窗回答。以「立场中立 × 核查从严」双向核验护主与盲目换新/过度简化偏见、数据归属与隐性删需求，按 `VERDICT: APPROVE/REJECT` 收口。
   - **有草案 · 显式强反方压力测试（`redteam`）**：**仅在用户明确点名“反驳我 / 挑刺 / 找死穴 / 压力测试”时触发**（不由主窗单方改切立场）。保留强对抗压测与双向实证校准（确无实质硬伤应直接 `APPROVE`）。
2. **离线禁联网前置补源**：脚本硬编码 `-c web_search="disabled"`；涉未安装外部工具、定价或社区现状时，**无论走 `ask`、`review` 还是 `redteam`，主窗均须先联网核查并把一手出处与关键参数写入简报/草案正文**再送审。
3. **两档写盘边界与调用**：
   - **默认主路径 · `codex-review.mjs ask|review|redteam`**：承诺**目标工作区零修改**（Git 仓快照守卫校验 `working_tree_unchanged: true`）；因工具写删系统临时 `-o` 文件（CLI 亦记录日志），**严禁宣称为全局零写盘**。默认 `--effort high`、`--timeout 900`；轻量局部二选一可传 `--effort medium`；非 Git 目录加 `--skip-git-repo-check`。
   ```powershell
   Set-Location '<target_dir>'
   $OutputEncoding = [System.Text.UTF8Encoding]::new($false)
   $projectCodexReview = Join-Path (Get-Location) '.agents\plugins\lean-dev\skills\lean-dev\scripts\codex-review.mjs'
   $globalCodexReview  = Join-Path $env:USERPROFILE '.gemini\config\plugins\lean-dev\skills\lean-dev\scripts\codex-review.mjs'
   $codexReview = if (Test-Path -LiteralPath $projectCodexReview -PathType Leaf) { $projectCodexReview } elseif (Test-Path -LiteralPath $globalCodexReview -PathType Leaf) { $globalCodexReview } else { throw '未找到 lean-dev 的 codex-review.mjs，请先运行 scripts/install.ps1 完成安装。' }

   # 4a. 无草案 · 盲审独立第二意见（隐藏主窗结论，无 VERDICT 行）
   @'
   原始问题：<接近用户原话的问题>
   不可删需求与既定约束：<保留业务目标、最新更正与硬红线，区分候选技术手段>
   待查本地路径：<仓库根与关键文件>
   外部一手资料摘要：<已核对的外部出处与关键参数；纯本机决策写“无外部未安装工具依赖”>
   '@ | node $codexReview ask --repo '<target_dir>' --brief-stdin

   # 4b. 有草案 · 默认双向实证复核（立场中立 × 核查从严，带 VERDICT: APPROVE/REJECT）
   @'
   <用户目标、最新更正、真实路径、决策草案、保持现状的影响、必要的外部资料摘要>
   '@ | node $codexReview review --repo '<target_dir>' --draft-stdin

   # 4c. 有草案 · 显式强反方压力测试（仅用户明确点名挑刺/压测时使用，带 VERDICT: APPROVE/REJECT）
   @'
   <待压测决策草案、对比对象、真实路径与一手外部资料摘要>
   '@ | node $codexReview redteam --repo '<target_dir>' --draft-stdin
   ```
   - **唯一受限回退 · 只读 `research` 子代理**：仅当用户明示严格零写盘（如 DSH 只读问询）或 Codex 故障不可用时按对应模式（盲审/复核/压测）回退；汇报须披露 **3 项局限**：① 同模型家族（存在共享盲区）；② 沙箱无网络访问；③ Windows 只读沙箱读 SQLite/共享内存可能出现假阳性（主窗须复核报错项）。
4. **主窗实证收口**：用一手证据核定左右建议的分歧。说清保留、修改或不做的理由，允许零改动。撤销已有能力、改变业务风险须另获明确授权。只读结论到此结束。
