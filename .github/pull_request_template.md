## 改动说明（大白话）

简要说明本次改动解决什么问题、带来什么实际影响。

## 实测环境声明

- 实测操作系统：（例如 Windows 11 / macOS 15 / Ubuntu 24.04）
- Node.js 版本：
- 未实机测试的平台（如实标注）：

## PR 自查清单

- [ ] 已运行 `npm test` 且全部通过（`0 failed`）
- [ ] 已运行 `npm run check:safety` 且 `0 hits`（允许你使用自己的合法 Git 署名）
- [ ] 如改动插件本体（`plugin.json` / `rules/` / `skills/`），已运行 `agy plugin validate . --strict --json` 通过（或说明本地无 `agy`）
- [ ] 确认未提交任何真实个人路径、用户名、Token、私钥或内部模型占位符编号
- [ ] 确认 `templates/` 中未使用字面量 `AGENTS.md` 或 `SKILL.md` 文件名
- [ ] 若改动用户可见行为或配置项，已同步更新文档与测试
