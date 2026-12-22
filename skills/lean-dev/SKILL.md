---
name: lean-dev
description: >-
  Lean dev workflow (v3.9). Use for multi-file dev,
  contract/state-risk refactors, or DSH workflow changes needing two-step
  triage, subagent summary discovery,
  hard-spec planning with Invariants
  in Window 1 Neon XHigh (no business code edits), cross-scope deletion
  5-check & archive/recycle-bin guard, on-demand references, in-mode Codex
  plan review (2 rounds default;
  up to 5), Orca one-way handoff,
  and real-entry verification. Skip for non-dev Q&A, read-only checks,
  or small direct fixes.
---

# 项目研发管家 · Lean Dev（v3.9 纯规划不写码 × 运行时防呆 × 不可破坏清单）

定位：配合 Antigravity `/plan`、**Orca 自动交棒**与 **DeepSeek Harness 运行轨**，守住 **窗口 1 `Neon (XHigh)` 绝不写业务代码**、**两步互斥分流**、**硬规格计划（含不可破坏清单）对照真源码外审**与 **空白新窗极简交棒和终验**。

## 五角色闭环分工与开窗入口

| 角色 | 模型 / 工具 | 核心职责 | 明确边界（不干什么） |
|---|---|---|---|
| **总分流 + 总规划** | `Gemini 4 Neon (XHigh)`（窗口 1） | 两步互斥分流；轻快直修只出要点；正式立项摘要摸底、大白话对齐、写硬规格计划（含不可破坏清单）、送审并仅落盘计划 | **绝不写或修改项目业务源码** |
| **独立只读外审** | `Codex gpt-6.3-astra`（`high`，窗口 1 内调） | 对照真源码只读审阅 4 类硬阻塞、契约与不可破坏清单（常规 2 轮；高危/僵住经批准最高 5 轮） | 不改文件、不抠非阻塞、不审非研发 |
| **编程现场主管** | `Orchestrator (Neon)` 内 `Neon (High)`（窗口 2） | 接方案锚点或直修要点仅出 `<= 15` 行极简指针放行施工、盯进度与卡壳救场 | **严禁重做分流、外审或逐段重抄计划** |
| **一线施工主程** | `Helium`（编排执行端 / 单模 `Helium (High)` 直跑） | 写业务代码、跑回归、隔离真样本/第一入口实测、DSH 运行与汇报走查并对照不可破坏清单终验 | 不擅自改大方向；卡壳回传 `Neon (High)` |
| **日常业务运行** | `DeepSeek Harness`（`DeepSeek V4.1 Flash`） | 按既有入口日常运行已交付项目产出业务结果 | 不改受追踪源码；遇缺陷记单交开发轨 |

**开窗入口建议（从源头省额）**：
- **已交付项目日常运行**：直接开 `DeepSeek Harness`，不进开发轨。
- **一眼明确小修 / 改文档 / 补单测 / 机械维护**：直接开 `Orchestrator (Neon)` 或单模 `Gemini Helium (High)`，免经 `Neon (XHigh)`。
- **复杂需求 / 新想法 / 拿不准是否写码**：开窗口 1（`Gemini 4 Neon XHigh`）走 Step 0 分流。

## Step 0：两步互斥分流（窗口 1 `Neon XHigh` 主导，严禁跳过）

### 第一步：先判「要不要写业务代码」
- **去向 A · 不写代码（本窗直接收工，严禁启动 Codex 审阅）**：
  1. **非研发 / 纯核查**：一次性本地操作、装环境、资料检索、纯问答或只查不改；批量翻查 `> 5` 文件、长日志或大量截图时，**先派只读 `research` 子代理只带回精炼摘要**，禁主窗裸吞；
  2. **已交付项目日常运行**：提示交回 `DeepSeek Harness` 按既有入口执行；
  3. **买/借劝退**（新工具或连续返工 `>= 2` 次；**若用户明示只修具体缺陷，跳过本条进第二步**）：先查成熟商业软件或高星开源，覆盖 `>= 80%` 直接大白话给替代方案并收工。

### 第二步：确认必须写业务代码后，再判「走轻还是走重」
- **去向 B · 轻快直修（跳过 Codex 外审；窗口 1 仍严禁写业务代码）**：
  - 放行条件（满足任一）：① 低风险局部改动（无跨模块契约/架构变更、无持久状态或迁移、不动 DSH 规范/入口，通常 `<= 3` 文件）；② **用户已给清定位/复现样本，并明示「只修复/免测试/免审阅」（优先尊重用户明示豁免）**。
  - 窗口 1 交棒：仅定位并整理修复要点与验收口径，**绝不修改业务源码**，直接 Orca 单向交棒空白窗口 2（**严禁在未新建计划时指向仓库残留旧 `PLAN.md`**；逐行确定用 `gemini-helium --effort high`，需兜底用 `gemini-pro-orchestrator-neon`；无 Orca 则提示手开执行窗），送达即收工。
  - 执行窗起步：若直接从窗口 2 起步，精准改码、未豁免则跑定向测试/真样本验后干净提交交付。
- **去向 C · 正式立项（进入 Stage 1）**：
  - 其余涉及跨模块契约、持久状态/并发/数据迁移、DSH 运行规范或根因未明任务（未被明示豁免），先定外审档位：
  - **常规档**（默认 `2` 轮 `gpt-6.3-astra` / `high`）或 **高危 / 升档**（须用户明确批准，最高 `5` 轮：高危提前定档，或常规 2 轮僵住停轮后批准升档）。

## Stage 1（窗口 1 · `Gemini 4 Neon XHigh` 纯规划与把关窗口，绝不写业务代码）

1. **隔离摘要摸底**：翻查 `> 5` 文件、大样本或截图时，**一律派只读 `research` 子代理带回精炼摘要**（Top 缺陷、路径行号、DSH 入口与硬测试红线）；必要时仅在隔离目录跑探针，绝不改主仓业务源码；要求全量回归 `0 failed` 时先核明原基线测试现状（重型装机核对分源与缓存隔离）。
2. **大白话对齐 & 5 项硬规格计划**：先用大白话确认改法、边界与验收口径再送审，仅做必要改动不额外抽象。计划必须写死 5 项：
   ① 精确改动清单（文件/模块与职责）；② 接口与数据结构契约（入出参、配置、报错口径）；③ 核心状态流转、异常边界与既有红线；④ 可执行离线测试、隔离真样本与第一入口判据；⑤ **不可破坏清单（Invariants）**（`1–5` 条独占一行：「**简短标题**：无论如何实现或调整，`<具体对象>` 必须保持 `<可核验性质>`」）。
   涉及跨范围删目录/仓库须按 `references/stage1-review-and-handoff.md` 在询问或定方案前完成 5 项活跃度核查（最近修改时间、未提交、未推送、Orca 活跃会话、周边引用）与单独置顶二次确认，默认冷归档或系统回收站禁未经专项确认直接永久销毁。
   若项目由 DSH 日常运行且改用户工作流，**必读 [references/dsh-runtime-spec.md](references/dsh-runtime-spec.md)**：保留唯一入口、禁绕过、Skill 索引与状态错位报错，覆盖 `AGENTS.md <= 800` 禁黑话、`SKILL.md <= 3,000` 字拆箱、预建 `BUGS.md`、防吞错防挂死自带白话双类数量摘要、只读禁写盘与脱敏转交单。
3. **同模式 Codex 只读把关**：全程留在规划模式通过 `--plan-stdin` 调 `codex-review.mjs` 对照真源码审阅（禁乒乓落盘）；仅用统一无打分 4 类硬阻塞 + 5 要素判 `APPROVE`/`REJECT`，到 `2`/`5` 上限仍 `REJECT` 强制停轮交用户拍板。
   - **执行 Codex 外审命令或核对 4 类硬阻塞细则前，必读 [references/stage1-review-and-handoff.md](references/stage1-review-and-handoff.md)**。
4. **仅落盘计划 + 定向单向交棒**：`APPROVE` 后仅切一次执行且只落盘计划文档（保证 `_reviews/` 在 `.gitignore`，写 `PLAN.md` 或增量更新 `PRD.md`/`TASKS.md` 并记锚点，绝不改业务源码）；按复杂度选 `Orchestrator (Neon)`（**严禁传 `--effort`**）或单模 `Helium (High)` 携带**本轮实际落盘路径及章节锚点**交棒空白窗口 2，确认 `prompt.outcome` 送达即结束窗口 1。
   - **执行 Orca 单向交棒与故障重放前，必读 [references/stage1-review-and-handoff.md](references/stage1-review-and-handoff.md)**。

## Stage 2（窗口 2 · 唯一业务代码落地与实测验收窗口）

1. **按模式清晰施工**：
   - **模式 A · `Orchestrator (Neon)`（默认）**：`Neon (High)` **严禁重做 Step 0 分流、严禁重跑外审、严禁通读无关代码、严禁逐段重抄计划**；开局仅出 **`<= 15` 行极简交棒指针**即 `exit_plan_mode` 放行 `Helium` 执行端：
     - **正式立项（去向 C）**：① 本轮实际落盘路径及章节锚点（兼容 `PLAN.md` 或 `PRD.md` / `TASKS.md`，**严禁忽略交棒锚点去自行猜测仓库里可能残留的历史旧 `PLAN.md`**）；② 首步；③ 偏差回传条件，并**显式锚定方案中的「不可破坏清单」**。
     - **轻快直修（去向 B）**：① 本次交棒修复要点与验收口径（**明确禁止引用仓库里可能残留的历史旧 `PLAN.md`**）；② 首步；③ 红线回传条件。
     - `Helium` 执行端串行写码、跑定向测试并干净提交，禁人为拆段回传，仅连续 2 轮卡壳、方案冲突或撞红线时 `enter_plan_mode` 回传。
   - **模式 B · 单模 `Gemini Helium (High)`**：仅读指定方案锚点（或直修要点，禁读旧 `PLAN.md`）与当步代码一口气落地提交，遇硬伤或清单冲突直接停手汇报。
2. **交付前硬门禁 & 不可破坏清单终验**：全量离线回归（`0 failed`）+ **通用工作区洁净检查（`git status -s`）** + **隔离真样本核读与第一入口实测**（受限未测须首行声明）+ **DSH 运行与汇报走查** + **逐条对照「不可破坏清单」终验**（冲突停手上报，严禁静默绕过）。
   - **跑项目内工具/长后台命令、交付前实测、网页/CP936 入口验证或 DSH 运行与汇报走查前，必读 [references/stage2-verification.md](references/stage2-verification.md)**。
3. **大白话直接交付 & 追改新窗铁律**：首段先报不可破坏清单终验与实测结论，正文禁内部代号（`Txx`、`AC-xx`、`P0-P2`）与 SHA，路径命令放技术附录；交付后追改一律新开空白窗口（日常运行回 DeepSeek Harness）。
