import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DEFAULT_CONFIG = Object.freeze({
  enabled: true,
  protectHandoverSource: true,
  protectCrossWorkspaceWrite: true,
  guardPwshSyntax: process.platform === 'win32',
  maxTempPyScriptsPerSession: 3,
  nestedTempWorkParents: Object.freeze([]),
  allowedExternalRoots: [],
  exemptProjects: [],
});

const PROTECTED_EXTENSIONS = new Set([
  '.py',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.jsx',
  '.ps1',
  '.bat',
  '.cmd',
  '.sh',
  '.bash',
  '.zsh',
  '.sql',
]);

const PROTECTED_BASENAMES = new Set(['pyproject.toml', 'package.json']);

const HANDOVER_ALLOWED_DIRS = new Set([
  '_tmp',
  'tmp',
  'logs',
  'reports',
  'state',
  'out_imgs',
  '_reviews',
  'backups',
]);

function resolveRealPathBestEffort(absPath) {
  try {
    return fs.realpathSync(absPath);
  } catch {
    const tail = [];
    let cur = absPath;
    while (true) {
      const parent = path.dirname(cur);
      if (parent === cur) return absPath;
      tail.unshift(path.basename(cur));
      cur = parent;
      if (fs.existsSync(cur)) {
        try {
          return path.join(fs.realpathSync(cur), ...tail);
        } catch {
          return absPath;
        }
      }
    }
  }
}

/**
 * Normalize a path for prefix comparison across Windows and POSIX roots,
 * resolving existing symlinks/junctions where possible.
 * @param {string} targetPath
 * @returns {string}
 */
export function normalizeForCompare(targetPath) {
  const resolved = resolveRealPathBestEffort(path.resolve(targetPath));
  const root = path.parse(resolved).root;
  const stripped = resolved.length > root.length ? resolved.replace(/[\\/]+$/, '') : resolved;
  return process.platform === 'win32' ? stripped.toLowerCase() : stripped;
}

/**
 * Check whether `targetPath` is equal to or nested inside `parentDir`.
 * @param {string} targetPath
 * @param {string} parentDir
 * @returns {boolean}
 */
export function isPathInside(targetPath, parentDir) {
  const target = normalizeForCompare(targetPath);
  const parent = normalizeForCompare(parentDir);
  if (target === parent) return true;
  const sep = parent.endsWith(path.sep) ? '' : path.sep;
  return target.startsWith(`${parent}${sep}`);
}

/**
 * Walk upward from `startPath` to find the nearest enclosing `.git` root.
 * @param {string} startPath
 * @returns {string | null}
 */
export function findGitRoot(startPath) {
  let current = path.resolve(startPath);
  try {
    if (fs.existsSync(current) && fs.statSync(current).isFile()) {
      current = path.dirname(current);
    }
  } catch {
    current = path.dirname(current);
  }
  while (true) {
    if (fs.existsSync(path.join(current, '.git'))) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

/**
 * Check whether `relPath` inside `gitRoot` is tracked by Git.
 * @param {string} gitRoot
 * @param {string} relPath
 * @returns {boolean}
 */
export function isGitTracked(gitRoot, relPath) {
  const posixRel = relPath.split(path.sep).join('/');
  const res = spawnSync(
    'git',
    ['--no-optional-locks', '-C', gitRoot, 'ls-files', '--error-unmatch', '--', posixRel],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
  if (res.error) {
    throw new Error(`git ls-files failed for "${posixRel}": ${res.error.message}`);
  }
  if (res.status === 0) return true;
  if (res.status === 1) return false;
  throw new Error(
    `git ls-files exited ${res.status} for "${posixRel}": ${(res.stderr || '').trim() || 'unknown error'}`,
  );
}

/**
 * Extract target file entries from `apply_patch` input text.
 * @param {string} patchText
 * @returns {{ path: string, op: 'add' | 'update' | 'delete' | 'move' }[]}
 */
export function extractApplyPatchPaths(patchText) {
  if (typeof patchText !== 'string' || !patchText) return [];
  const entries = [];
  for (const rawLine of patchText.split(/\r?\n/)) {
    const line = rawLine.trim();
    const addMatch = line.match(/^\*\*\*\s+Add File:\s+(.+)$/);
    if (addMatch) {
      entries.push({ path: addMatch[1].trim(), op: 'add' });
      continue;
    }
    const updMatch = line.match(/^\*\*\*\s+Update File:\s+(.+)$/);
    if (updMatch) {
      entries.push({ path: updMatch[1].trim(), op: 'update' });
      continue;
    }
    const delMatch = line.match(/^\*\*\*\s+Delete File:\s+(.+)$/);
    if (delMatch) {
      entries.push({ path: delMatch[1].trim(), op: 'delete' });
      continue;
    }
    const moveMatch = line.match(/^\*\*\*\s+Move to:\s+(.+)$/);
    if (moveMatch) {
      entries.push({ path: moveMatch[1].trim(), op: 'move' });
    }
  }
  return entries;
}

/**
 * Find an unquoted top-level `&&` or `||` operator in a PowerShell 5.1 command.
 * Ignores single/double-quoted strings, here-strings (`@'...'@` / `@"..."@`), and `#` comments.
 * @param {string} command
 * @returns {'&&' | '||' | null}
 */
export function findUnquotedChainingOp(command) {
  if (typeof command !== 'string' || (!command.includes('&&') && !command.includes('||'))) {
    return null;
  }
  const len = command.length;
  let i = 0;

  while (i < len) {
    const ch = command[i];

    // PowerShell here-strings: @'<newline>...<newline>'@ or @"<newline>...<newline>"@
    if (ch === '@' && (command[i + 1] === "'" || command[i + 1] === '"')) {
      const q = command[i + 1];
      let j = i + 2;
      while (j < len && (command[j] === ' ' || command[j] === '\t')) j += 1;
      if (command[j] === '\r' || command[j] === '\n') {
        const endMarker = `\n${q}@`;
        const idx = command.indexOf(endMarker, j);
        if (idx === -1) return null;
        i = idx + endMarker.length;
        continue;
      }
    }

    // Line comment starting with # outside quotes
    if (ch === '#') {
      const nl = command.indexOf('\n', i);
      if (nl === -1) break;
      i = nl + 1;
      continue;
    }

    // Single-quoted string ('' is escaped single quote)
    if (ch === "'") {
      i += 1;
      while (i < len) {
        if (command[i] === "'") {
          if (command[i + 1] === "'") {
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    // Double-quoted string (` escapes next char; "" also escapes)
    if (ch === '"') {
      i += 1;
      while (i < len) {
        if (command[i] === '`') {
          i += 2;
          continue;
        }
        if (command[i] === '"') {
          if (command[i + 1] === '"') {
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    if (command[i] === '&' && command[i + 1] === '&') return '&&';
    if (command[i] === '|' && command[i + 1] === '|') return '||';
    i += 1;
  }

  return null;
}

/**
 * Detect multi-line `python -c ...` inline invocations prone to PS 5.1 quoting errors.
 * Allows stdin piping such as `@' ... '@ | python -`.
 * @param {string} command
 * @returns {boolean}
 */
export function detectMultiLinePythonC(command) {
  if (typeof command !== 'string' || !command.includes('\n')) return false;
  return /(?:^|[;\n|])\s*(?:&\s*)?(?:['"][^'"\r\n]*python(?:\.exe)?['"]|python(?:\.exe)?)\b[^\r\n]*\s-c\s+["']/im.test(
    command,
  );
}

function isProtectedSourceFile(relPath) {
  const posixRel = relPath.split(path.sep).join('/');
  const parts = posixRel.split('/').filter(Boolean);
  if (parts.length === 0) return false;
  const base = parts[parts.length - 1].toLowerCase();
  if (base === 'bugs.md') return false;
  if (HANDOVER_ALLOWED_DIRS.has(parts[0].toLowerCase())) return false;
  if (PROTECTED_BASENAMES.has(base)) return true;
  const ext = path.extname(base);
  return PROTECTED_EXTENSIONS.has(ext);
}

function isHandoverProject(gitRoot, config) {
  const exempt = (config.exemptProjects || []).map((p) => normalizeForCompare(p));
  if (exempt.includes(normalizeForCompare(gitRoot))) return false;
  return fs.existsSync(path.join(gitRoot, 'PRD.md')) || fs.existsSync(path.join(gitRoot, 'BUGS.md'));
}

function isTempPyTarget(absTarget, sessionCwd, cfg = DEFAULT_CONFIG) {
  if (path.extname(absTarget).toLowerCase() !== '.py') return false;
  if (isPathInside(absTarget, os.tmpdir())) return true;
  if (sessionCwd && path.isAbsolute(sessionCwd) && isPathInside(absTarget, sessionCwd)) {
    const parts = path.relative(sessionCwd, absTarget).split(path.sep).filter(Boolean);
    const topDir = parts[0]?.toLowerCase();
    if (parts.length >= 2 && (topDir === '_tmp' || topDir === 'tmp')) return true;
    const rawParents = Array.isArray(cfg?.nestedTempWorkParents)
      ? cfg.nestedTempWorkParents
      : DEFAULT_CONFIG.nestedTempWorkParents;
    const parents = new Set(
      rawParents.map((p) => String(p || '').trim().toLowerCase()).filter(Boolean),
    );
    if (
      parts.length >= 4 &&
      parents.has(topDir) &&
      (parts[2]?.toLowerCase() === '_tmp' || parts[2]?.toLowerCase() === 'tmp')
    ) {
      return true;
    }
  }
  return false;
}

function collectWriteTargets(name, args) {
  if ((name === 'edit' || name === 'write') && typeof args?.file_path === 'string' && args.file_path.trim()) {
    return [{ path: args.file_path.trim(), op: name }];
  }
  if (name === 'apply_patch' && typeof args?.input === 'string') {
    return extractApplyPatchPaths(args.input);
  }
  return [];
}

/**
 * Evaluate a single DSH tool execution against the 4 runtime guardrail rules.
 * @param {{
 *   name: string,
 *   args: any,
 *   sessionCwd?: string,
 *   config?: typeof DEFAULT_CONFIG,
 *   sessionState?: { tempPyPaths: Set<string> },
 *   isGitTrackedFn?: (gitRoot: string, relPath: string) => boolean,
 *   gitRootFn?: (targetPath: string) => string | null,
 * }} input
 * @returns {{ deny: boolean, rule?: string, reason?: string }}
 */
export function evaluateToolCall({
  name,
  args,
  sessionCwd = '',
  config = DEFAULT_CONFIG,
  sessionState,
  isGitTrackedFn = isGitTracked,
  gitRootFn = findGitRoot,
}) {
  const cfg = { ...DEFAULT_CONFIG, ...config };
  if (!cfg.enabled) return { deny: false };

  if (name === 'pwsh' && cfg.guardPwshSyntax) {
    const cmd = typeof args?.command === 'string' ? args.command : '';
    const badOp = findUnquotedChainingOp(cmd);
    if (badOp) {
      return {
        deny: true,
        rule: 'pwsh-chaining',
        reason: `[dsh-runtime-guard:pwsh-chaining] Windows PowerShell 5.1 不支持顶层 "${badOp}" 连接符，请改用分号 ";" 换行或检查 $LASTEXITCODE。`,
      };
    }
    if (detectMultiLinePythonC(cmd)) {
      return {
        deny: true,
        rule: 'pwsh-python-c',
        reason:
          "[dsh-runtime-guard:pwsh-python-c] Windows PowerShell 5.1 中多行 python -c 极易触发引号转义与语法报错，请改用 UTF-8 管道：设置 $OutputEncoding = [System.Text.UTF8Encoding]::new($false) 后通过 @' ... '@ | python - 执行，或直接调用既有 .py 脚本。",
      };
    }
    return { deny: false };
  }

  if (name !== 'edit' && name !== 'write' && name !== 'apply_patch') {
    return { deny: false };
  }

  const targets = collectWriteTargets(name, args);
  if (targets.length === 0) return { deny: false };

  const baseDir = sessionCwd && path.isAbsolute(sessionCwd) ? sessionCwd : process.cwd();
  const resolvedTargets = targets.map((t) => ({
    ...t,
    absPath: path.isAbsolute(t.path) ? path.resolve(t.path) : path.resolve(baseDir, t.path),
  }));

  if (cfg.protectCrossWorkspaceWrite && sessionCwd && path.isAbsolute(sessionCwd)) {
    const allowedRoots = [sessionCwd, os.tmpdir(), ...(cfg.allowedExternalRoots || [])];
    for (const item of resolvedTargets) {
      const insideAllowed = allowedRoots.some((root) => root && isPathInside(item.absPath, root));
      if (!insideAllowed) {
        return {
          deny: true,
          rule: 'cross-workspace',
          reason: `[dsh-runtime-guard:cross-workspace] 拦截跨工作区写入 "${item.absPath}"（当前工作目录为 "${sessionCwd}"）。请新开目标项目会话或先获用户明确授权后再操作。`,
        };
      }
    }
  }

  if (cfg.protectHandoverSource) {
    for (const item of resolvedTargets) {
      const gitRoot = gitRootFn(item.absPath);
      if (!gitRoot || !isHandoverProject(gitRoot, cfg)) continue;
      const relPath = path.relative(gitRoot, item.absPath);
      if (!relPath || relPath.startsWith('..')) continue;
      if (isProtectedSourceFile(relPath) && isGitTrackedFn(gitRoot, relPath)) {
        const posixRel = relPath.split(path.sep).join('/');
        return {
          deny: true,
          rule: 'source-protect',
          reason: `[dsh-runtime-guard:source-protect] 拦截修改受 Git 追踪源码 "${posixRel}"：该项目含 PRD.md/BUGS.md，按 lean-dev 契约 DSH 日常运行不修改受追踪源码。请立即停手，将现象、触发命令与日志路径追加到根目录 BUGS.md 交回 Antigravity 开发轨修复。`,
        };
      }
    }
  }

  const limit = Number(cfg.maxTempPyScriptsPerSession);
  if (Number.isFinite(limit) && limit > 0 && sessionState?.tempPyPaths) {
    const newTempPaths = [];
    for (const item of resolvedTargets) {
      if ((item.op === 'write' || item.op === 'add') && isTempPyTarget(item.absPath, sessionCwd, cfg)) {
        const key = normalizeForCompare(item.absPath);
        if (!sessionState.tempPyPaths.has(key) && !newTempPaths.includes(key)) {
          newTempPaths.push(key);
        }
      }
    }
    if (newTempPaths.length > 0 && sessionState.tempPyPaths.size + newTempPaths.length > limit) {
      return {
        deny: true,
        rule: 'temp-script-limit',
        reason: `[dsh-runtime-guard:temp-script-limit] 本会话已在临时目录新建 ${sessionState.tempPyPaths.size} 个一次性 .py 脚本（上限 ${limit}）。DSH 日常运行应优先调用既有标准入口；若缺能力请停手记录至 BUGS.md 交回 Antigravity 开发轨。`,
      };
    }
    for (const key of newTempPaths) {
      sessionState.tempPyPaths.add(key);
    }
  }

  return { deny: false };
}
