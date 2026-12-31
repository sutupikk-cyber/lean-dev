---
name: lean-dev
description: >-
  Evaluate whether a development change is needed, audit projects for simplification,
  plan or implement fixes, refactors and DSH workflow changes. Use for Codex review,
  authorized Orca handoff and delivery checks. Everyday use of delivered tools stays with DSH.
---

# 项目研发管家 · Lean Dev

## Step 0  先定交付物，再决定是否开发

读用户原话、最新更正和已有主记录，分清用户要的结果、必要约束和可替换的做法。已有具体决定继续有效，只有用户改变决定、适用条件变化或新证据推翻原判断时才重评。笼统的「全面维修」「精简」不重开已否决事项。研究、复盘、核查或仅要方案，交付所求即停。明确要求实现的目标按授权推进。

逐项核实候选，包含上游已定性的「真缺陷」。沿实际入口看谁在什么条件下会遇到、最终损失什么。模拟反例能证明路径存在，还要核对本机用法。分清已发生、仅模拟、样本不足和未记录。正常操作反复受阻、核心约定受损，或有证据会丢失人工成果、泄露凭据、误发误扣时，主动处理。首次迁移也按可证损失判断，无历史事故不足以排除高损风险。

先查现有流程能否解决。正常差异可保持现状。偶发故障能及时发现并安全恢复时，沿用错开操作、下游独立核对或报错重跑。核实人工负担、补救时机、重复执行的副作用。再比较局部修复与新增机制对正常路径的耗时、误拦、维护和沟通成本。撤下没有实际收益的候选，可全部无需改动。只对剩余工作分流。

- **A 只读**。核查可以零项。高代价分叉或建议删功能、撤提交、推翻现役方案，按 [stage1-review.md](references/stage1-review.md) §4 主动独立复核。已交付项目日常运行交 DSH。新工具或返工 `>= 2` 次未明示强修，先查商业或高星开源替代，覆盖 `>= 80%` 时比较剩余缺口与迁移成本再推荐。
- **B 轻快直修**。仅限已授权、边界清楚的低风险局部修改。读清上下文后就地修改、定向验证、检查差异并干净提交。免测或免审只作用于明确指定的环节，不改变风险分级。
- **C 正式立项**。涉及跨模块或核心接口、持久状态、迁移、架构重写、DSH 工作流变更，走 Stage 1。仅问可行性或复盘仍按 A 回答。

## Stage 1  窗口 1 规划与只读审阅

1. **摸底**。由 Gemini 4 Neon (XHigh) 规划。如获准分工且需查 `> 5` 文件或大量截图，可派只读调研取摘要，主窗亲核决定结论的原始证据。按 [stage1-review.md](references/stage1-review.md) §1 核基线与必要假设。
2. **对齐**。先查事实，授权内的技术细节自行决定。仅当选择实质影响业务结果、用法、费用或已有保护，多个合理选项后果不同，且缺少合理默认方案时，才请用户权衡。用户说「没看懂」时先重审提问必要性，技术问题直接解释结论，业务分歧用实际场景说明取舍。质疑不代表同意或撤销。必要事实无法查明时只问缺口，需明确授权的动作仍单独确认。最新更正同步至方案、送审和交接。
3. **规划**。按 [rewrite-architecture.md](references/rewrite-architecture.md) §1 选择实现。写清改动文件、接口与数据约定、状态与异常边界、验收判据、明确不做项（Non-Goals）及按需高风险不变量。改技能读该文 §3。改 DSH 项目工作流读 [dsh-spec.md](references/dsh-spec.md)。跨范围删除按 [safety-runtime.md](references/safety-runtime.md) §1。
4. **审阅**。按 [stage1-review.md](references/stage1-review.md) §2–3 用 [prompts.md](references/prompts.md) 的 plan 做 Codex 只读外审。主窗核实意见，必要时举证反驳。确认无需开发就说明理由停止。常规最多两轮，高危或僵住经批准最多五轮。
5. **授权**。APPROVE 只代表技术通过；未过审或无覆盖终稿的有效实施授权前窗口 1 不写业务源码。核读完整意见，按约定交付方案。授权覆盖终稿时，按 [orca-handoff.md](references/orca-handoff.md) §1 判定：满足轻窗集中 4 条件可本窗按 [stage2-verify.md](references/stage2-verify.md) 门禁就地收口（遇扩面、契约冲突或连续 2 轮未解停手切窗口 2 或回传）；否则交棒空白窗口 2，范围未变不重复请示。仅同意方向、要求暂停或范围变化时先停工。

## Stage 2  窗口 2 施工或过审轻窗收口与验收

- **写入前**（含 B、轻窗收口、重启与恢复）按 [orca-handoff.md](references/orca-handoff.md) §1 确认最新授权、目标状态和同仓在途工作。冲突或无法确认先停本窗写入。
- 默认 Orchestrator (Neon) 由 Neon (High) 给出 `<= 15` 行指针，再 `exit_plan_mode` 放行 Helium。机械改动可由 Gemini Helium (High) 单模执行。依据本轮交接范围与行为测试施工，遇范围变化、契约冲突、红线或连续两次失败停手回传。
- 缓存、重盘、后台、弹窗、音视频/多图、跨仓重活、脏提交或限流读 [safety-runtime.md](references/safety-runtime.md)。按 [stage2-verify.md](references/stage2-verify.md) 完成验证和干净提交。交付先讲实际结果、未测项与影响。
