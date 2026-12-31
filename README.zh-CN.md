# 项目研发管家 · Lean Dev（v4.0.7）

[English](README.md) · **简体中文**

[![CI](https://github.com/sutupikk-cyber/lean-dev/actions/workflows/ci.yml/badge.svg)](https://github.com/sutupikk-cyber/lean-dev/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-f4c430?style=flat-square)](LICENSE)
[![Node.js 20+](https://img.shields.io/badge/Node.js-20%2B-339933?style=flat-square)](package.json)

**防止 AI 编程助手瞎改代码、过度设计，或在越聊越脏的上下文里白烧额度。**

Lean Dev 为 AI 开发加上四道轻量关卡：先判断是否值得改（**允许结论为“无需改动”**）、动工前让独立的 **Codex 只读审查** 挑刺把关、在**干净上下文**中按契约施工，并通过**行为测试 + 真样本/入口实测 + 洁净工作区**交付。

> **跨平台验收透明声明**：本项目当前**仅在 Windows（PowerShell 5.1 + Node.js）完成实机验收通过**。`codex-review.mjs` 与 `packages/dsh-runtime-guard` 已完成代码级跨平台适配并接入三平台 CI，**macOS / Linux 处于征集社区实机验证与 PR 共创阶段**，欢迎通过 Issue 或 PR 认领测试！

![Lean Dev 工作流总览](assets/workflow-overview.svg)

---

## 快速上手

### 方式一：通用 Agent Skill 一键安装（支持 Claude Code、Cursor、Codex、Antigravity、Gemini CLI 等 70+ 工具）

一行命令装入 `lean-dev` 技能（包含 `SKILL.md`、全部 7 份参考规范与内置 `scripts/codex-review.mjs` 审查脚本）：

```bash
npx skills add sutupikk-cyber/lean-dev
```

安装完成后（例如落盘在 `.agents/skills/lean-dev/`），检查 Codex 只读审查环境：

```bash
node .agents/skills/lean-dev/scripts/codex-review.mjs check
```

### 方式二：完整 Antigravity 插件 + Windows 一键安装（已实机验收）

```powershell
git clone https://github.com/sutupikk-cyber/lean-dev.git
Set-Location '.\lean-dev'
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\install.ps1 -Scope Global
node scripts/doctor.mjs
```

需要项目级安装、安全卸载、环境变量、五角色分层配模表、完整 PowerShell / POSIX 命令或 Orca 换窗交棒模板？见 **[完整安装、五角色配模与命令手册](docs/setup-and-commands.md)**。

---

## 真实拦截案例（装了之后能挡住什么坑）

### 1. 动工前拦下越权的 GitHub 公开发布
- **发生了什么**：用户只授权“把最新版同步到 GitHub”，但规划 AI 顺手把 `gh release create v4.0.7` 塞进了同步计划。
- **Lean Dev 挡住了什么**：只读 Codex 外审（Round 1，112 秒）直接给出 `VERDICT: REJECT`，按 `rules/AGENTS.md` 指出越权公开发布与两处提交/扫描顺序问题；修订后 Round 2（23 秒）`APPROVE` 放行。
- [查看完整脱敏案例](examples/case-unauthorized-release-blocked.md)

### 2. “精简重构”时揪出被误删的安全二次确认红线
- **发生了什么**：精简防过度设计规则时，草案保留了活跃度检查和冷归档条款，却不小心漏掉了“删活跃目录必须置顶单独二次确认”。
- **Lean Dev 挡住了什么**：只读 Codex 外审在改动任何文件前精准给出 `File:Line` 回归证据（`VERDICT: REJECT`），两行补回规则并锁定离线断言，防止安全底线静默退化。
- [查看完整脱敏案例](examples/case-safety-regression-caught.md) · [5 项硬规格计划书样例](examples/sample-hard-spec-plan.md)

---

## 包含模块（核心 vs 可选增强）

| 模块 | 解决什么问题 | 是否必需 | 文档入口 |
|---|---|---|---|
| **核心分流与工作流 Skill**（`rules/`、`skills/lean-dev/`） | 先判值不值得改、硬规格规划、验收与洁净工作区门禁 | 核心 | [docs/setup-and-commands.md](docs/setup-and-commands.md) |
| **Codex 只读审查 CLI**（`codex-review.mjs`） | 带 Git 零改动守卫的 `plan` / `ask` / `review` / `redteam` 只读把关 | 需 Codex CLI | [docs/setup-and-commands.md](docs/setup-and-commands.md) |
| **五角色配模与干净换窗交棒**（Orca CLI） | 省高配额度、自动拉起全新空白窗口隔离旧上下文 | 可选 | [docs/setup-and-commands.md](docs/setup-and-commands.md) |
| **日常运行期源码护栏**（`packages/dsh-runtime-guard`） | 零依赖 Cordis 插件，日常跑活时硬拦截受追踪源码改动 | 可选 | [packages/dsh-runtime-guard/README.md](packages/dsh-runtime-guard/README.md) |

---

## 能力边界、本地测试与开源共创

- **能力边界**：这套工作流能帮你省额度、防跑偏、挡住静默回归，但**替代不了人的判断**——涉及业务取舍、跨范围清理或线上发布时，仍由你亲自拍板。
- **全量离线测试与通用脱敏门禁**：
  ```bash
  npm test
  ```
- **开源共创**：欢迎参与 macOS / Linux 实机验证、英文规则翻译与更多 Agent 适配，详见 [CONTRIBUTING.md](CONTRIBUTING.md) 与 [CHANGELOG.md](CHANGELOG.md)。

[MIT License](LICENSE) © 2026 苏坡浩
