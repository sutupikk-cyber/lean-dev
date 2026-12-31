# Changelog

本项目遵循开源共创与实机透明原则：**当前仅在 Windows 环境完成实机验收通过**，macOS / Linux 已完成代码级跨平台适配并接入三平台 CI，开放社区实测与 PR 共创。

五角色统一口径：**规划师**（`Gemini 4 Neon XHigh`）· **审查员**（`Codex gpt-6.3-astra High`）· **现场主管**（`Orchestrator Neon High`）· **施工员**（`Gemini Helium High`）· **操作员**（`DeepSeek V4.1 Flash` / `DeepSeek Harness`）。

## v4.0.7（同步 v3.9.3–v4.0.7 通用演进）

- **价值优先分流与防过度设计校准**：
  - 强化 Step 0 先核用户真实目标、已有流程与不处理的损失，支持证据充分时答复「无需改动」；
  - 区分业务项目既有约束与插件自身 `<= 5,000 Token` 体积门禁，新增业务技能正向编写规范与临时绕行「删除触发条件」规范（`references/rewrite-architecture.md`）。
- **16 文件解耦架构与 `<= 5,000 Token` 自举瘦身**：
  - 将原混装参考文档拆分为 7 份单一真源文档：`rewrite-architecture.md`、`stage1-review.md`、`orca-handoff.md`、`stage2-verify.md`、`safety-runtime.md`、`dsh-spec.md`、`prompts.md`；
  - `rules/AGENTS.md` 收紧至 `<= 3,000 B`，`SKILL.md` 瘦身为清晰单向路由骨架。
- **去向 A 重大分叉三路单轮只读审阅（`ask` / `review` / `redteam`）**：
  - `codex-review.mjs` 拆分为薄入口 + 4 份子库（`lib/codex-bin.mjs`、`lib/git-guard.mjs`、`lib/prompt-args.mjs`、`lib/jsonl-verdict.mjs`），完整保留开源版跨平台探测、opt-in 缓存、Windows `.cmd` 转义、`CODEX_WINDOWS_SANDBOX`、`task_complete.error` 强拦截与 17 个公开导出（兼容 `scripts/doctor.mjs`）；
  - 新增 `ask`（无草案盲审，无 `VERDICT`）、`review`（有草案默认双向实证复核）与 `redteam`（用户显式点名强反方压测），`plan` 复审锁死原阻塞与新回归验证。
- **过审轻窗就地收口与并行写入边界**：
  - 统一「未过审或无有效实施授权前不写业务源码」第一闸门，同时支持满足轻窗集中 4 条件时由窗口 1 按 `stage2-verify.md` 门禁就地收口，其余按 Orca 双轨模板交棒空白窗口 2；
  - 补充已授权并行施工的写入归属/唯一合入窗、Orca 三档开窗选型（含上游版本避坑与删除触发条件）、音视频/多图分页、跨仓重活隔离、后台超时闭环与中途追问直答规则。
- **模块化跨平台黑盒契约测试**：
  - 将原单体插件测试拆分为 `tests/fixtures/mock-codex.mjs` 与 4 份独立套件（`codex-review-unit`、`codex-review-plan`、`codex-review-ops`、`plugin-contract`），覆盖全部 5 个子命令、跨平台路径与 `<= 5,000 Token` 自举上限。

## v3.9.2（开源共创首发版本）

- **全线同步默认执行端为 `Gemini Helium`**：恢复「默认带监理交棒 `Orchestrator (Neon)`（严禁传 `--effort`）+ 逐行确定机械改动可用单模直跑 `Gemini Helium (High)`」双轨结构，并清除现行文档中的过时执行端标注。
- **跨平台代码级适配与开源套件**：
  - `codex-review.mjs` 升级支持跨平台 `PATH` 查找（Windows 优先 `.exe`/`.cmd`/`.bat`/`.com`，避开无扩展名 bash shim）、Windows `.cmd`/`.bat` 安全参数转义、按平台裁剪隔离参数与 symlink 安全主入口检测；
  - 外审脚本入口定位升级为「项目级安装（`.agents/plugins/lean-dev/...`）优先、全局安装回退」，避免旧版全局插件覆盖项目内副本；
  - 配套 Windows 一键安装/安全卸载脚本（`scripts/install.ps1`、`scripts/uninstall.ps1`）、跨平台自检（`scripts/doctor.mjs`）、分层脱敏门禁（`scripts/check-public-safety.mjs`）、统一测试入口与三平台 CI 矩阵；
  - 随仓开源 DSH 运行期硬拦截插件（`packages/dsh-runtime-guard/` `v0.2.0`），移除私有默认目录，按平台自动切换 PowerShell 5.1 语法护栏，并拆分为零依赖单测与可选 DSH 集成测试；
  - 提供去人格化的通用模板（`templates/`）与硬规格计划样例（`examples/sample-hard-spec-plan.md`）。

## v3.9.1

- 将高确定性/逐行确定任务的单模直跑推荐入口与交棒模板升级为 `--model gemini-helium --effort high`。
- 复杂多模块或需监理兜底任务继续使用 `Orchestrator (Neon)`（`--model gemini-pro-orchestrator-neon`，严禁传 `--effort`）。

## v3.9.0

- **施工期运行时防呆与后台长命令纪律**：明确 Windows 低完整性标签工作区的临时目录与第三方缓存非点号隔离要求；长后台命令须设置超时提醒，续等须真实调用定时工具，排查卡慢须回溯前文报错。
- **Stage 1 原有基线核对与通用工作区洁净门禁**：要求全量回归 `0 failed` 时先核明原基线测试现状；重型装机核对分源、`NO_PROXY`/代理与大包超时参数（排除非重型普通开发仓）；将 `git status -s` 提级为所有项目必过的通用工作区洁净门禁。

## v3.8.0

- **固化跨范围删目录防呆双规则**：删除超出初始任务范围的目录或仓库前，须先完成 5 项活跃度核查（最近修改时间、未提交、未推送、Orca 活跃会话、周边引用）；命中任一活跃信号须置顶单独二次确认，严禁打包混问；清理默认走冷归档或系统回收站，未经专项确认严禁直接永久销毁。

## v3.7.0

- **新增 DSH 运行与汇报按需规范唯一真源**（`references/dsh-spec.md`，原 `dsh-runtime-spec.md`）：完整保留原四件套（唯一入口、禁绕过开关、Skill 索引、端口挂旧工作区显式报错），补齐轻模型减负（`AGENTS.md <= 800`、`SKILL.md <= 3,000` 字拆箱、预建 `BUGS.md`、防吞错/防挂死/保成果）、双层白话摘要（分项闭合 + 跨单位换算）、只读问询禁写盘并标「未写入」、敏感信息脱敏及 5 要素「转交开发单」。
- **严格守住适用边界**：仅适用于由 DeepSeek Harness 日常运行且改造用户工作流的项目；非 DSH 普通开发仓严禁套用拒审。
