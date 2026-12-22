# 示例硬规格计划书：给日报导出命令增加 JSON 格式支持

> 这是一份脱敏、精炼的 5 项硬规格计划书样例，用来展示 **窗口 1（规划师）** 在送交只读外审前应该写清什么内容。

## 1. 精确改动清单

| 文件路径 | 改动职责 |
|---|---|
| `src/exporter.js` | 新增 `formatReport(rows, format)` 分支，支持 `'markdown'`（默认）与 `'json'`。 |
| `src/cli.js` | 新增 `--format <markdown\|json>` 参数解析，非法值显式报错退出码 `2`。 |
| `tests/exporter.test.mjs` | 补充默认 Markdown 兼容、JSON 字段完整性、非法格式报错及空数据边界单测。 |
| `README.md` | 在常用命令节补一行 `--format json` 使用示例。 |

## 2. 接口与数据结构契约

- 函数签名保持向后兼容：`formatReport(rows, format = 'markdown')`。
- JSON 输出结构固定为：
  ```json
  {
    "schema_version": 1,
    "total_items": 1,
    "items": [{ "title": "示例任务", "status": "done" }]
  }
  ```
- `total_items` 必须严格等于 `items.length`。
- 非法 `--format` 值不得静默回退到 Markdown，必须向 `stderr` 输出白话错误并退出码 `2`。

## 3. 核心状态流转与异常边界

- `rows` 为空数组时：`markdown` 返回既有空报告文本，`json` 返回 `{ "schema_version": 1, "total_items": 0, "items": [] }`。
- 输入文件缺失或不可读时：直接抛出带文件路径的错误并退出码 `1`，不生成空输出文件。
- 严禁覆盖已有输出文件而不提示（维持既有 `--out` 防覆盖行为）。

## 4. 可执行离线测试、隔离真样本与第一入口验收判据

- 离线单测：`node --test tests/exporter.test.mjs` → 全绿（`0 failed`）。
- 工作区洁净：`git status -s` 无临时文件残留。
- 隔离真实样本与第一入口：在临时目录准备脱敏示例数据文件，分别执行：
  - `node src/cli.js --input <tmp_sample.csv>` → 输出与改造前逐字节一致；
  - `node src/cli.js --input <tmp_sample.csv> --format json` → 退出码 `0`、`JSON.parse` 成功且 `total_items === items.length`；
  - `node src/cli.js --input <tmp_sample.csv> --format xml` → 退出码 `2` 且报错包含可选格式说明。

## 5. 不可破坏清单（Invariants）

1. **默认输出完全兼容**：无论如何实现或调整，未传 `--format` 时 CLI 输出格式与退出码必须保持与改造前逐字节一致。
2. **禁止静默吞错或降级**：无论如何实现或调整，非法 `--format` 或缺失输入文件必须保持显式报错并以非零退出码终止，不得静默回退为默认值。
3. **数量口径闭合**：无论如何实现或调整，JSON 导出结果中的 `total_items` 必须保持严格等于 `items.length`。
4. **既有防覆盖行为不退化**：无论如何实现或调整，`--out` 遇到已存在目标文件且未传覆盖选项时必须保持拒绝覆盖。
5. **零额外运行时依赖**：无论如何实现或调整，`package.json` 必须保持零新增第三方依赖，仅使用 Node.js 内置模块。
