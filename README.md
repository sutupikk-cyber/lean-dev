# Lean Dev (v4.0.7)

**English** · [简体中文](README.zh-CN.md)

[![CI](https://github.com/sutupikk-cyber/lean-dev/actions/workflows/ci.yml/badge.svg)](https://github.com/sutupikk-cyber/lean-dev/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-f4c430?style=flat-square)](LICENSE)
[![Node.js 20+](https://img.shields.io/badge/Node.js-20%2B-339933?style=flat-square)](package.json)

**Stop AI coding agents from over-engineering, breaking working code, or burning tokens in dirty loops.**

Lean Dev adds four lightweight gates to your AI coding workflow: check whether a change is worth making first (**"no change needed"** is a valid outcome), run an **independent read-only review** via Codex CLI before editing code, execute in a **clean context**, and verify with **behavior tests, real-entry checks, and a clean Git tree**.

> **Platform status**: Currently **verified end-to-end on Windows (PowerShell 5.1 + Node.js)** only. `codex-review.mjs` and `packages/dsh-runtime-guard` are cross-platform adapted with 3-platform CI passing; **macOS / Linux real-machine testing and PRs are welcome**.

![Lean Dev workflow overview](assets/workflow-overview.svg)

---

## Quick Start

### Option A — Universal Agent Skill (Claude Code, Cursor, Codex, Antigravity, Gemini CLI & 70+ agents)

Install the `lean-dev` workflow skill (includes `SKILL.md`, all 7 reference guides, and the bundled `scripts/codex-review.mjs` CLI):

```bash
npx skills add sutupikk-cyber/lean-dev
```

Once installed (for example under `.agents/skills/lean-dev/`), verify Codex read-only review readiness:

```bash
node .agents/skills/lean-dev/scripts/codex-review.mjs check
```

> **Language note**: Skill trigger metadata is English; internal reference docs under `skills/lean-dev/` are currently authored in Chinese (modern multilingual models follow them directly; English translation PRs are welcome).

### Option B — Full Antigravity Plugin + Windows Setup (verified end-to-end)

```powershell
git clone https://github.com/sutupikk-cyber/lean-dev.git
Set-Location '.\lean-dev'
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\install.ps1 -Scope Global
node scripts/doctor.mjs
```

Need project-scoped install, safe uninstall, environment variables, POSIX snippets, or Orca handoff commands? See **[Setup, 5-Role Architecture & Command Reference](docs/setup-and-commands.md)**.

---

## Real Showcases (What Lean Dev Actually Catches)

### 1. Blocked an unauthorized public GitHub release before any command ran
- **What happened**: The user only authorized syncing the latest release files to GitHub, but the planning agent bundled `gh release create v4.0.7` into the sync plan.
- **What Lean Dev caught**: Read-only Codex review (`plan` Round 1, 112s) returned `VERDICT: REJECT`, citing the exact authorization boundary in `rules/AGENTS.md` and flagging two verification ordering flaws. Round 2 (23s) confirmed the fix and returned `VERDICT: APPROVE`.
- [Read the full case study](examples/case-unauthorized-release-blocked.md)

### 2. Caught a silent safety-rule regression during a "simplification" refactor
- **What happened**: While slimming down anti-overengineering rules to cut false rejections, a draft accidentally dropped the mandatory *separate second confirmation* required before deleting active directories.
- **What Lean Dev caught**: Read-only Codex review flagged the exact `File:Line` contract drop (`VERDICT: REJECT`) before a single rule file was edited, keeping the safety gate intact with a two-line restore and one offline assertion.
- [Read the full case study](examples/case-safety-regression-caught.md) · [Sample 5-part hard-spec plan](examples/sample-hard-spec-plan.md)

---

## What's Inside (Core vs Optional Modules)

| Module | What it gives you | Required? | Reference |
|---|---|---|---|
| **Triage & Workflow Skill** (`rules/`, `skills/lean-dev/`) | Value-first triage, hard-spec planning, verification & clean-tree gates | Core | [docs/setup-and-commands.md](docs/setup-and-commands.md) |
| **Read-Only Codex Review CLI** (`codex-review.mjs`) | Git-guarded read-only `plan`, `ask`, `review`, and `redteam` subcommands | Needs Codex CLI | [docs/setup-and-commands.md](docs/setup-and-commands.md) |
| **5-Role Split & Clean-Window Handoff** (Orca CLI) | Automated fresh-window handoff (`Neon` planning → `Helium` execution) | Optional | [docs/setup-and-commands.md](docs/setup-and-commands.md) |
| **Daily-Ops Runtime Guard** (`packages/dsh-runtime-guard`) | Zero-dependency Cordis guard blocking tracked source edits during daily ops | Optional | [packages/dsh-runtime-guard/README.md](packages/dsh-runtime-guard/README.md) |

---

## Boundaries, Testing & Contributing

- **Honest boundaries**: Lean Dev reduces drift, wasted tokens, and silent regressions, but **does not replace human judgment** on product trade-offs, destructive cleanup, or public releases.
- **Run offline tests & public safety scan**:
  ```bash
  npm test
  ```
- **Contribute**: macOS / Linux real-machine verification, English skill translations, and additional agent adapters are especially welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) and [CHANGELOG.md](CHANGELOG.md).

[MIT License](LICENSE) © 2026 苏坡浩
