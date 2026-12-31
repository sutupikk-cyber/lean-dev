/**
 * Cross-platform Codex CLI binary resolution, safe process execution, and self-check.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const MAX_BUFFER_BYTES = 64 * 1024 * 1024;

export class CliError extends Error {
  constructor(message, exitCode = 2, category = 'startup_error') {
    super(message);
    this.name = 'CliError';
    this.exitCode = exitCode;
    this.category = category;
  }
}

export function getDefaultModel() {
  return process.env.CODEX_PLAN_MODEL || 'gpt-6.3-astra';
}

function validateCodexPath(candidate, source) {
  const trimmed = String(candidate || '').trim();
  if (!trimmed) throw new CliError(`Codex CLI path from ${source} is empty.`, 2, 'startup_error');
  if (/\.sandbox-bin/i.test(trimmed)) {
    throw new CliError(`Refusing incomplete Codex binary in .sandbox-bin: ${trimmed}`, 2, 'startup_error');
  }
  if (!fs.existsSync(trimmed) || !fs.statSync(trimmed).isFile()) {
    throw new CliError(`Codex CLI binary not found at ${trimmed} (${source}).`, 2, 'startup_error');
  }
  return trimmed;
}

function getPathValue(env) {
  if (!env || typeof env !== 'object') return '';
  if (typeof env.PATH === 'string') return env.PATH;
  const key = Object.keys(env).find((k) => k.toLowerCase() === 'path');
  return key ? String(env[key] || '') : '';
}

export function findCodexInPath({ env = process.env, platform = process.platform } = {}) {
  const rawPath = getPathValue(env);
  if (!rawPath.trim()) return null;
  const delim = platform === process.platform ? path.delimiter : (platform === 'win32' ? ';' : ':');
  const winNames = ['codex.exe', 'codex.cmd', 'codex.bat', 'codex.com'];
  const dirs = rawPath.split(delim).map((d) => d.trim().replace(/^"(.*)"$/, '$1')).filter(Boolean);

  for (const dir of dirs) {
    if (/\.sandbox-bin/i.test(dir)) continue;
    if (platform === 'win32') {
      for (const name of winNames) {
        const candidate = path.join(dir, name);
        if (/\.sandbox-bin/i.test(candidate)) continue;
        try {
          if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
        } catch {
          // Skip unreadable entries.
        }
      }
    } else {
      const candidate = path.join(dir, 'codex');
      if (/\.sandbox-bin/i.test(candidate)) continue;
      try {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          fs.accessSync(candidate, fs.constants.X_OK);
          return candidate;
        }
      } catch {
        // Skip non-executable entries.
      }
    }
  }
  return null;
}

export function resolveCodexExe({ env = process.env, platform = process.platform } = {}) {
  if (env.CODEX_CLI_EXE?.trim()) {
    return validateCodexPath(env.CODEX_CLI_EXE, 'CODEX_CLI_EXE');
  }

  // Cache is strictly opt-in via CODEX_EXE_CACHE_FILE to avoid trusting shared temp directories.
  const cacheFile = env.CODEX_EXE_CACHE_FILE?.trim() || '';
  if (cacheFile && fs.existsSync(cacheFile)) {
    try {
      const cached = fs.readFileSync(cacheFile, 'utf8').trim();
      if (cached) return validateCodexPath(cached, `cache:${cacheFile}`);
    } catch {
      // Stale cache entry; fall through to PATH / Appx lookup.
    }
  }

  let resolved = findCodexInPath({ env, platform });

  if (!resolved && platform === 'win32') {
    const psCmd = "(Get-AppxPackage -Name 'OpenAI.Codex' | Select-Object -First 1 -ExpandProperty InstallLocation)";
    const ps = spawnSync('powershell.exe', ['-NoProfile', '-Command', psCmd], {
      encoding: 'utf8',
      shell: false,
      maxBuffer: MAX_BUFFER_BYTES,
      env,
    });
    if (!ps.error && ps.status === 0) {
      const loc = (ps.stdout || '').trim();
      if (loc) {
        const appxExe = path.join(loc, 'app', 'resources', 'codex.exe');
        if (fs.existsSync(appxExe) && fs.statSync(appxExe).isFile()) {
          resolved = validateCodexPath(appxExe, 'Get-AppxPackage');
        }
      }
    }
  }

  if (!resolved) {
    throw new CliError(
      'Codex CLI not found. Install Codex CLI into PATH or set CODEX_CLI_EXE to the executable path.',
      2,
      'startup_error',
    );
  }

  if (cacheFile) {
    try {
      fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
      fs.writeFileSync(cacheFile, `${resolved}\n`, 'utf8');
    } catch {
      // Non-fatal cache write failure.
    }
  }
  return resolved;
}

function quoteWinArgv(arg) {
  const s = String(arg);
  if (/[\r\n\0]/.test(s)) {
    throw new CliError('Refusing argument containing CR, LF, or NUL control character for Windows cmd shim.', 2, 'startup_error');
  }
  const needsQuotes = s.length === 0 || /[\s"&()[\]{}^=;!'+,`~<>|]/.test(s);
  if (!needsQuotes) return s;
  let escaped = '"';
  let backslashes = 0;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (ch === '\\') {
      backslashes += 1;
    } else if (ch === '"') {
      escaped += '\\'.repeat(backslashes * 2 + 1) + '"';
      backslashes = 0;
    } else {
      escaped += '\\'.repeat(backslashes) + ch;
      backslashes = 0;
    }
  }
  escaped += '\\'.repeat(backslashes * 2) + '"';
  return escaped;
}

export function buildWinCmdLine(exePath, args = []) {
  const exe = String(exePath || '');
  if (!exe || /[\r\n\0]/.test(exe)) {
    throw new CliError('Invalid Windows command shim path (empty or contains control characters).', 2, 'startup_error');
  }
  const innerParts = [quoteWinArgv(exe), ...args.map(quoteWinArgv)];
  return `"${innerParts.join(' ')}"`;
}

export function spawnCodex(codexExe, args, opts = {}) {
  const isScript = /\.(m?js|cjs)$/i.test(codexExe);
  if (isScript) {
    return spawnSync(process.execPath, [codexExe, ...args], {
      ...opts,
      shell: false,
      maxBuffer: MAX_BUFFER_BYTES,
    });
  }
  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(codexExe)) {
    const cmdLine = buildWinCmdLine(codexExe, args);
    const comspec = process.env.ComSpec || 'cmd.exe';
    return spawnSync(comspec, ['/d', '/s', '/c', cmdLine], {
      ...opts,
      shell: false,
      windowsVerbatimArguments: true,
      maxBuffer: MAX_BUFFER_BYTES,
    });
  }
  return spawnSync(codexExe, args, {
    ...opts,
    shell: false,
    maxBuffer: MAX_BUFFER_BYTES,
  });
}

export function runCheck() {
  let exe;
  try {
    exe = resolveCodexExe();
  } catch (err) {
    process.stdout.write(`${JSON.stringify({ ok: false, error: err.message })}\n`);
    process.exit(1);
  }
  const ver = spawnCodex(exe, ['--version'], { encoding: 'utf8' });
  const login = spawnCodex(exe, ['login', 'status'], { encoding: 'utf8' });
  const cachePath = path.join(os.homedir(), '.codex', 'models_cache.json');
  const planModel = getDefaultModel();
  const models = { [planModel]: false };
  let present = false;
  let cacheErr;
  if (fs.existsSync(cachePath)) {
    present = true;
    try {
      const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
      const slugs = new Set((parsed.models || []).map((m) => m?.slug).filter(Boolean));
      models[planModel] = slugs.has(planModel);
    } catch (e) {
      cacheErr = e.message;
    }
  }
  const ok = !ver.error && ver.status === 0 && !login.error && login.status === 0;
  const out = {
    ok,
    codex_exe: exe,
    version: `${ver.stdout || ''}\n${ver.stderr || ''}`.trim(),
    version_exit_code: ver.status ?? -1,
    login_status: `${login.stdout || ''}\n${login.stderr || ''}`.trim(),
    login_exit_code: login.status ?? -1,
    models_cache_present: present,
    models,
    ...(cacheErr ? { models_cache_error: cacheErr } : {}),
  };
  process.stdout.write(`${JSON.stringify(out)}\n`);
  process.exit(ok ? 0 : 1);
}
