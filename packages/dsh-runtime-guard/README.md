# `dsh-runtime-guard`

面向 **DeepSeek Harness** 的零侵入 `tools/pre-execute` Cordis 硬拦截护栏插件（通过 `cordis.patch.yml` 挂载，无需修改 `app.asar`）。

> **实机验收状态**：当前仅在 Windows 环境完成真实 Desktop ASAR 与全局 npm `@deepseek-ai/dsh` 双轨集成实测；macOS / Linux 已完成代码级跨平台适配（默认关闭 Windows PowerShell 5.1 语法拦截），欢迎社区提交实机反馈与 PR。

## 4 条核心护栏规则

1. **`protectHandoverSource`**（`edit`、`write`、`apply_patch`）：当目标 Git 仓库根包含 `PRD.md` 或 `BUGS.md` 时，拦截修改受 Git 追踪的源码文件（`.py`、`.js`、`.mjs`、`.cjs`、`.ts`、`.tsx`、`.jsx`、`.ps1`、`.bat`、`.cmd`、`.sh`、`.bash`、`.zsh`、`.sql`、`pyproject.toml`、`package.json`）。放行 `BUGS.md` 与运行期目录（`_tmp/`、`tmp/`、`logs/`、`reports/`、`state/`、`out_imgs/`、`_reviews/`、`backups/`）。
2. **`protectCrossWorkspaceWrite`**（`edit`、`write`、`apply_patch`）：拦截写入当前会话 `workingDirectory` 之外的路径（放行系统临时目录 `os.tmpdir()` 与 `allowedExternalRoots`）。
3. **`guardPwshSyntax`**（`pwsh`）：拦截顶层未加引号的 `&&` / `||` 连接符与多行 `python -c "..."` 内联调用（避免 Windows PowerShell 5.1 语法报错；**仅 Windows 默认开启**，在 macOS / Linux 上默认关闭以免误拦 PowerShell 7+，也可显式配置 `true`/`false`）。
4. **`maxTempPyScriptsPerSession`**（`write`、`apply_patch` Add File）：限制单个会话在 `_tmp/`、`tmp/`、系统临时目录（及自定义 `nestedTempWorkParents/<batch>/_tmp|tmp/`）新建一次性 `.py` 脚本数量（默认上限 `3`；重复编辑已创建脚本不计新增）。

## 挂载方式

### 方式 A：在 `cordis.patch.yml` 中按 `file:///` 手动挂载（零打包，推荐本地使用）

Windows 示例（路径请按实际位置替换）：

```yaml
- insert:
    - id: runtime-guard
      name: "file:///C:/Users/<user>/Projects/lean-dev/packages/dsh-runtime-guard/lib/index.js"
      config:
        maxTempPyScriptsPerSession: 3
        nestedTempWorkParents: []
        allowedExternalRoots: []
        exemptProjects: []
```

macOS / Linux 示例：

```yaml
- insert:
    - id: runtime-guard
      name: "file:///home/<user>/Projects/lean-dev/packages/dsh-runtime-guard/lib/index.js"
      config:
        maxTempPyScriptsPerSession: 3
        nestedTempWorkParents: []
```

### 方式 B：声明式补丁结构（`cordis.patch.yml`）

包内已包含 `dsh.bundle.patch: "./cordis.patch.yml"` 与标准 `cordis.patch.yml`，可供兼容插件加载机制的 DSH 环境声明挂载。

## 全配置表

| 配置项 | 类型 | 默认值 | 说明 |
|---|---|---|---|
| `enabled` | `boolean` | `true` | 是否启用护栏插件 |
| `protectHandoverSource` | `boolean` | `true` | 是否保护含 `PRD.md`/`BUGS.md` 项目的受追踪源码 |
| `protectCrossWorkspaceWrite` | `boolean` | `true` | 是否拦截跨工作区写入 |
| `guardPwshSyntax` | `boolean` | `process.platform === 'win32'` | 是否拦截 PS 5.1 不兼容的顶层 `&&`/`||` 与多行 `python -c` |
| `maxTempPyScriptsPerSession` | `number` | `3` | 单会话新建临时 `.py` 脚本上限（设为 `<= 0` 关闭） |
| `nestedTempWorkParents` | `string[]` | `[]` | 可选的嵌套批次父目录名列表（匹配 `<parent>/<batch>/_tmp|tmp/`） |
| `allowedExternalRoots` | `string[]` | `[]` | 额外允许写入的外部目录列表 |
| `exemptProjects` | `string[]` | `[]` | 豁免源码保护的 Git 仓库根路径列表 |

## 紧急旁路与安全边界

- **紧急旁路**：为当前进程/会话设置环境变量 `DSH_RUNTIME_GUARD=0` 可临时放行全部护栏规则。
- **拦截边界说明**：本插件仅在 `tools/pre-execute` 钩子中检查 `edit`、`write`、`apply_patch` 与 `pwsh` 四个工具调用的显式参数（其中 `pwsh` 仅做 PowerShell 5.1 语法检查，不解析任意 shell 重定向或子进程写入），并非操作系统级沙箱隔离。
- **失败开放（fail-open）**：若 `workingDirectory` 服务异常或内部抛出未预期错误，会输出 warn 日志并放行本次调用，避免锁死日常运行。
- **PowerShell 7+ 说明**：在 Windows 上若你确实使用 `pwsh` 7+ 并希望允许 `&&`/`||`，请在配置中显式设置 `guardPwshSyntax: false`。
- **回滚**：从对应 profile 的 `cordis.patch.yml` 中移除 `id: runtime-guard` 条目即可完整回滚。

## 测试命令

```bash
# 零依赖单元测试（Windows / macOS / Linux / CI 通用）
npm test

# 可选：本机真实 DeepSeek Harness 双轨集成测试
# 未安装 DSH 时默认跳过并退 0；设 REQUIRE_DSH_INTEGRATION=1 时缺失或失败均退 1
npm run test:integration
```
