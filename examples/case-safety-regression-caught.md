# Case Study 2: Caught a Silent Safety-Rule Regression During a "Simplification" Refactor

> **Source**: Adapted and fully desensitized from the real `lean-dev` v4.0.2 anti-overengineering review (`codex-review.mjs plan`, Round 1: `120.3s` -> `REJECT`; fixed and closed before editing live rules).

---

## English Summary

### The Situation
During a v4.0.2 refactor aimed at preventing over-engineering and reducing noisy review rejections, the planning agent condensed the cross-scope directory deletion guardrail inside the review prompt (`skills/lean-dev/references/prompts.md`).

The condensed draft kept:
- the 5-signal activity check before deleting out-of-scope directories, and
- the cold-archive / system Recycle Bin default (no permanent deletion without explicit approval).

**What silently disappeared**: the mandatory **pinned separate second confirmation** whenever any active signal is detected (preventing an agent from bundling an active workspace together with obsolete directories in a single confirmation question).

### What Happened Without vs With Lean Dev

| Without Read-Only Review | With Lean Dev (`codex-review.mjs plan`) |
|---|---|
| The refactor looks cleaner and shorter, ships smoothly, and silently weakens the review gate. | **Round 1 (`120.3s`) returned `VERDICT: REJECT`** before a single live file was edited. |
| Future reviews can no longer block a plan that bundles active and obsolete directories in one mixed prompt, because the review runner only injects the prompt block (`prompts.md`), not sibling docs. | Reviewer traced `prompts.md`, `safety-runtime.md`, and `prompt-args.mjs`, proving the exact contract drop and requesting a 2-line restore plus 1 offline assertion. |

### Why This Case Matters
"Simplify the rules" is one of the easiest ways for an AI coding agent to accidentally erase a hard-won safety invariant while making a diff look clean. Having an independent read-only reviewer verify **against existing contracts and code paths** catches silent regressions at almost zero repair cost.

---

## 简体中文摘要

### 场景
在 v4.0.2「精简防过度设计规则」重构中，规划 AI 压缩了审阅提示词（`skills/lean-dev/references/prompts.md`）里关于“跨范围删目录”的硬阻塞条款。

草案保留了「5 项活跃度核查」和「默认冷归档/系统回收站」，却**不小心删掉了“命中任一活跃信号时必须置顶单独二次确认、严禁与废弃目录打包混问”这一关键条款**。

### 只读外审拦下了什么
- **Round 1（120.3 秒）直接判 `VERDICT: REJECT`**：
  - 对照 `prompts.md`、`safety-runtime.md` 与 `prompt-args.mjs` 举证：外审脚本只会提取 `prompts.md` 中对应的提示词块，不会自动补读其他文档；一旦提示词块漏掉“单独二次确认”，以后把活跃目录和废弃目录打包混问的危险方案就会失去拒审依据。
  - 给出的修复成本极低：两处规则补回该条款 + 在插件契约测试里补 1 条离线断言锁定，**零改动部署架构、未触碰任何现役文件就提前闭环**。
