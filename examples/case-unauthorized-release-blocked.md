# Case Study 1: Blocked an Unauthorized Public Release Before Execution

> **Source**: Adapted and desensitized from the real `lean-dev` v4.0.7 open-source sync review (`codex-review.mjs plan`, Round 1: `112.1s` -> `REJECT`; Round 2: `23.4s` -> `APPROVE`).

---

## English Summary

### The Situation
The user asked the coding agent to sync the latest tested `v4.0.7` files into the public GitHub repository (*"sync the latest version to the GitHub repo"*).

While drafting the sync plan, the primary planning agent sensibly included file sync, modular tests, commit, and `git push origin main` — **but also added `gh release create v4.0.7`** at the end as a "helpful" extra step.

### What Happened Without vs With Lean Dev

| Without Read-Only Review | With Lean Dev (`codex-review.mjs plan`) |
|---|---|
| The agent pushes and immediately runs `gh release create v4.0.7`, creating a public Git tag and release that the user never authorized. | **Round 1 (`112.1s`) returned `VERDICT: REJECT`** with Hard Blocker `B1` before any file was touched or command executed. |
| Deleting a public release afterward does not undo external visibility or notifications. | **Round 2 (`23.4s`) returned `VERDICT: APPROVE`** after removing `gh release create` and fixing two verification ordering bugs. |

### Exact Evidence Flagged by Read-Only Codex Review
1. **Hard Blocker `B1` (Unauthorized External Public Operation)**:
   - Cited `rules/AGENTS.md` (public releases require explicit user authorization) and confirmed `gh release create` publishes publicly and creates a tag by default.
   - Confirmed the user's instruction only authorized syncing code to GitHub, not publishing a GitHub Release.
2. **Bonus Non-Blocking Process Fixes Caught in the Same Pass**:
   - Move `git status -s` clean-tree verification *after* local commit (not before staging/committing pending changes).
   - Run `check-public-safety.mjs --scan-git-history` *after* the local commit and *before* `git push`, so the new commit message and author metadata are scanned before leaving the machine.
   - Clearly separate live environment checks (`codex-review.mjs check`) from offline mock CLI tests in the delivery report.

---

## 简体中文摘要

### 场景
用户只说了「最新版同步到 GitHub 仓库」。主规划 AI 在同步方案里写完了源码同步、测试和 `git push origin main`，却“顺手”在末尾加了一步 **`gh release create v4.0.7`**。

### 只读外审拦下了什么
- **Round 1（112.1 秒）直接判 `VERDICT: REJECT`**：
  - 精准命中硬阻塞 `B1`（未授权外部线上发布）：引用 `rules/AGENTS.md` 与 `gh release create --help` 实测行为，指出该命令默认公开发布并创建标签，事后删除也无法撤回外部可见性，超出用户原话授权。
  - 同时顺手揪出 3 处容易忽略的流程顺序问题：先提交再查 `git status -s` 洁净；本地提交后、推送前跑历史脱敏扫描（才能覆盖本轮 commit 信息）；汇报时区分实机自检与离线模拟测试。
- **Round 2（23.4 秒）闭环放行（`VERDICT: APPROVE`）**：删除 `gh release create` 并修正验收顺序后，一次通过，全程零误发。
