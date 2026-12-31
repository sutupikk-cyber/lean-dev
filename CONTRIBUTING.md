# 开源共创指南（CONTRIBUTING）

感谢你关注并参与 **lean-dev**（项目研发管家）的开源共创！本项目最初在作者的日常项目中沉淀成型，现以 MIT 协议开源，欢迎一起完善跨平台体验与更多 Agent 适配。

> **实机验收状态**：当前仅在 **Windows（PowerShell 5.1 + Node.js 24）** 完成实机端到端验收；macOS 与 Linux 已完成代码级跨平台适配，正在征集社区实机验证报告与修复 PR。

## 5 大共创认领方向

1. **macOS / Linux 实机验证与适配**：验证 `codex-review.mjs` POSIX 路径解析、`dsh-runtime-guard` 与 `doctor.mjs` 在 macOS / Linux 上的真实运行表现，补齐一键安装脚本（如 `scripts/install.sh`）。
2. **更多外审与执行工具适配**：在不破坏既有默认契约的前提下，探索接入 Claude Code、Cursor、Gemini CLI 等其他只读审查或执行端适配器。
3. **跨平台 CI 与边界测试强化**：完善 GitHub Actions 三平台矩阵与常见异常输入（含空格路径、符号链接、异常编码、不同版本 CLI）的回归覆盖。
4. **文档、模板与中文实战示例**：补充更多脱敏的硬规格计划书样例、DSH 运行模板与新手 5 分钟排坑 FAQ。
5. **DSH 运行期护栏扩展**：按社区真实踩坑经验，为 `packages/dsh-runtime-guard` 提交可选配置规则与零依赖单测。

## 本地验证命令

提交 PR 前请在仓库根目录运行：

```bash
npm test
```

`npm test` 会串行执行：

1. `tests/codex-review-{unit,plan,ops}.test.mjs` 与 `tests/plugin-contract.test.mjs`（16 文件插件契约、跨平台 `codex-review.mjs` 5 子命令、项目优先外审定位与模板规范）
2. `tests/tooling.test.mjs`（脱敏门禁、环境自检、以及 Windows 下的隔离安装/卸载验证）
3. `packages/dsh-runtime-guard` 零依赖单元测试（`rules.test.mjs` + `plugin.test.mjs`）
4. `scripts/check-public-safety.mjs`（通用隐私与脱敏门禁）

> **关于 Git 提交署名**：默认 `npm test` 与 `npm run check:safety` 运行的是**通用脱敏门禁**，**完全允许任意合法社区贡献者使用自己的 Git 署名提交 PR**（`--verify-git-author` 仅在维护者首次公开发布基线校验时本地使用，不会拦截社区 PR）。

若本机安装了 DeepSeek Harness，可选运行真实双轨集成测试：

```powershell
# Windows PowerShell 5.1
Set-Location '<repo_root>'
$env:REQUIRE_DSH_INTEGRATION = '1'
npm run test:dsh-integration
```

若改动了插件本体或 `rules/`/`skills/`，建议同时执行：

```bash
agy plugin validate . --strict --json
```

## 隐私脱敏红线

提交任何代码、文档、测试或 Issue 截图前，请务必确认：

- 不包含个人用户名或本机家目录绝对路径（请改用 `<user>`、`your-name` 或合成临时路径）；
- 不包含任何 API Key、Token、私钥或内部账号信息；
- 不包含内部模型占位符编号；
- 不包含未经脱敏的真实业务数据或私人项目名；
- 在 `templates/` 中严禁使用字面量 `AGENTS.md` 或 `SKILL.md` 作为文件名，防止工具将模板误加载为生效规则。

## PR 提交自查清单

- 变更聚焦单一主题，不夹带无关格式化改动；
- 诚实写明**实际测试过的操作系统与工具版本**（未实机测试的平台请明确标注）；
- `npm test` 与 `npm run check:safety` 均通过（`0 failed`）；
- 若新增配置项或改变行为，已同步更新对应 `README.md` / `CHANGELOG.md` / 单测；
- 所有说明文字优先使用简洁清晰的大白话，避免堆砌无上下文缩写。
