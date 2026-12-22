#!/usr/bin/env node
/**
 * Cross-platform zero-dependency environment self-check for lean-dev.
 * Required checks: Node.js >= 20, Git, Codex CLI (resolution, version, login, model cache).
 * Optional checks: Antigravity plugin installation (project-first or global), Orca CLI, DSH CLI.
 * Exits 0 if all required checks pass (even when optional tools are missing), 1 otherwise.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildWinCmdLine,
  getDefaultModel,
  resolveCodexExe,
} from '../skills/lean-dev/scripts/codex-review.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

function parseCliArgs(argv) {
  const opts = { json: false, redact: false, pluginDir: '', projectDir: '' };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--redact') {
      opts.redact = true;
    } else if (arg === '--plugin-dir' && i + 1 < argv.length) {
      opts.pluginDir = path.resolve(argv[++i]);
    } else if (arg === '--project-dir' && i + 1 < argv.length) {
      opts.projectDir = path.resolve(argv[++i]);
    } else if (arg === '-h' || arg === '--help') {
      process.stdout.write('Usage: node scripts/doctor.mjs [--json] [--redact] [--plugin-dir <path>] [--project-dir <path>]\n');
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

function redactHome(value, homeDir = os.homedir()) {
  if (typeof value !== 'string' || !value || !homeDir) return value;
  const escapedWin = homeDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const posixHome = homeDir.split(path.sep).join('/');
  const escapedPosix = posixHome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const flags = process.platform === 'win32' ? 'gi' : 'g';
  return value
    .replace(new RegExp(escapedWin, flags), '~')
    .replace(new RegExp(escapedPosix, flags), '~');
}

function redactAllStrings(value, homeDir) {
  if (typeof value === 'string') return redactHome(value, homeDir);
  if (Array.isArray(value)) return value.map((item) => redactAllStrings(item, homeDir));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = redactAllStrings(v, homeDir);
    }
    return out;
  }
  return value;
}

function redactReport(report) {
  const home = os.homedir();
  const redactItem = (item) => {
    const out = { ...item };
    if (item.id === 'codex' && out.exe) {
      const safeLogin = out.ok ? 'authenticated' : 'unauthenticated';
      const safeVersion = typeof out.version === 'string' && out.version ? out.version : 'unknown version';
      out.login_status = safeLogin;
      out.detail = `${out.exe} | ${safeVersion} | ${safeLogin} | model(${out.plan_model})=${out.plan_model_cached ? 'cached' : 'not-in-cache'}`;
    } else if (typeof out.login_status === 'string') {
      out.login_status = out.ok ? 'authenticated' : 'unauthenticated';
    }
    return redactAllStrings(out, home);
  };
  return redactAllStrings({
    ...report,
    required: report.required.map(redactItem),
    optional: report.optional.map(redactItem),
  }, home);
}

function runTool(exe, args) {
  if (/\.(m?js|cjs)$/i.test(exe)) {
    return spawnSync(process.execPath, [exe, ...args], { encoding: 'utf8', shell: false });
  }
  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(exe)) {
    const cmdLine = buildWinCmdLine(exe, args);
    return spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', cmdLine], {
      encoding: 'utf8', shell: false, windowsVerbatimArguments: true,
    });
  }
  return spawnSync(exe, args, { encoding: 'utf8', shell: false });
}

function findCommandOnPath(names, env = process.env, platform = process.platform) {
  const key = Object.keys(env).find((k) => k.toLowerCase() === 'path');
  const raw = key ? String(env[key] || '') : '';
  if (!raw.trim()) return null;
  const delim = platform === process.platform ? path.delimiter : (platform === 'win32' ? ';' : ':');
  for (const dir of raw.split(delim).map((d) => d.trim().replace(/^"(.*)"$/, '$1')).filter(Boolean)) {
    for (const name of names) {
      const candidate = path.join(dir, name);
      try {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          if (platform !== 'win32') fs.accessSync(candidate, fs.constants.X_OK);
          return candidate;
        }
      } catch { /* Continue searching. */ }
    }
  }
  return null;
}

function checkPluginDir(dirPath) {
  const manifestPath = path.join(dirPath, 'plugin.json');
  if (!fs.existsSync(manifestPath)) return { valid: false, reason: 'missing plugin.json' };
  try {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (manifest.name !== 'lean-dev') {
      return { valid: false, reason: `unexpected name: ${manifest.name}` };
    }
    return { valid: true, version: manifest.version || 'unknown', path: dirPath };
  } catch (err) {
    return { valid: false, reason: err.message };
  }
}

export function runDoctor(opts = {}, env = process.env) {
  const required = [];
  const optional = [];

  // 1. Node.js >= 20
  const major = Number(process.versions.node.split('.')[0]);
  const nodeOk = Number.isInteger(major) && major >= 20;
  required.push({
    id: 'node',
    label: 'Node.js >= 20',
    ok: nodeOk,
    detail: `v${process.versions.node}`,
    hint: nodeOk ? null : '请安装 Node.js 20 或更高版本。',
  });

  // 2. Git
  const gitRes = runTool('git', ['--version']);
  const gitOk = !gitRes.error && gitRes.status === 0;
  required.push({
    id: 'git',
    label: 'Git',
    ok: gitOk,
    detail: gitOk ? (gitRes.stdout || '').trim() : (gitRes.error?.message || `exit ${gitRes.status}`),
    hint: gitOk ? null : '请安装 Git 并确保 git 命令在 PATH 中可用。',
  });

  // 3. Codex CLI
  const planModel = getDefaultModel();
  let codexExe = null;
  let codexCheckOk = false;
  let codexDetail = '';
  let codexHint = null;
  let modelCached = false;
  let modelsCachePresent = false;
  let versionStr = '';
  let loginStr = '';

  try {
    codexExe = resolveCodexExe({ env, platform: process.platform });
    const ver = runTool(codexExe, ['--version']);
    const login = runTool(codexExe, ['login', 'status']);
    versionStr = `${ver.stdout || ''}\n${ver.stderr || ''}`.trim();
    loginStr = `${login.stdout || ''}\n${login.stderr || ''}`.trim();
    const cachePath = path.join(os.homedir(), '.codex', 'models_cache.json');
    if (fs.existsSync(cachePath)) {
      modelsCachePresent = true;
      try {
        const data = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
        modelCached = new Set((data.models || []).map((m) => m?.slug).filter(Boolean)).has(planModel);
      } catch { /* Leave false. */ }
    }
    const verOk = !ver.error && ver.status === 0;
    const loginOk = !login.error && login.status === 0;
    codexCheckOk = verOk && loginOk;
    codexDetail = `${codexExe} | ${versionStr || 'unknown version'} | ${loginStr || 'unknown login'} | model(${planModel})=${modelCached ? 'cached' : 'not-in-cache'}`;
    if (!verOk) {
      codexHint = 'Codex CLI 无法正常执行 --version，请确认安装包完整或重设 CODEX_CLI_EXE。';
    } else if (!loginOk) {
      codexHint = 'Codex CLI 尚未登录，请先运行 codex login 完成登录后重试。';
    }
  } catch (err) {
    codexDetail = err instanceof Error ? err.message : String(err);
    codexHint = '请安装 Codex CLI 到 PATH，或设置环境变量 CODEX_CLI_EXE 指向有效可执行文件。';
  }

  required.push({
    id: 'codex',
    label: 'Codex CLI',
    ok: codexCheckOk,
    detail: codexDetail,
    exe: codexExe,
    version: versionStr || null,
    login_status: loginStr || null,
    plan_model: planModel,
    models_cache_present: modelsCachePresent,
    plan_model_cached: modelCached,
    hint: codexHint,
  });

  // Optional 1: Antigravity lean-dev plugin installation
  const candidates = [];
  if (opts.pluginDir) {
    candidates.push({ scope: 'explicit', dir: path.resolve(opts.pluginDir) });
  } else {
    const projectBase = opts.projectDir ? path.resolve(opts.projectDir) : process.cwd();
    candidates.push({ scope: 'project', dir: path.join(projectBase, '.agents', 'plugins', 'lean-dev') });
    candidates.push({ scope: 'global', dir: path.join(os.homedir(), '.gemini', 'config', 'plugins', 'lean-dev') });
  }

  let matchedPlugin = null;
  for (const cand of candidates) {
    const res = checkPluginDir(cand.dir);
    if (res.valid) {
      matchedPlugin = { scope: cand.scope, path: res.path, version: res.version };
      break;
    }
  }
  optional.push({
    id: 'antigravity-plugin',
    label: 'Antigravity lean-dev 插件',
    ok: Boolean(matchedPlugin),
    detail: matchedPlugin
      ? `${matchedPlugin.scope} (${matchedPlugin.version}): ${matchedPlugin.path}`
      : `未检测到已安装副本（已查：${candidates.map((c) => c.dir).join(' | ')}）`,
    plugin: matchedPlugin,
    hint: matchedPlugin
      ? null
      : '可选：在 Windows 上运行 scripts/install.ps1 -Scope Global 或 -Scope Project 完成安装。',
  });

  // Optional 2: Orca CLI
  const orcaNames = process.platform === 'win32'
    ? ['orca.exe', 'orca.cmd', 'orca.bat']
    : ['orca'];
  const orcaExe = findCommandOnPath(orcaNames, env);
  let orcaOk = false;
  let orcaDetail = '未在 PATH 中检测到';
  if (orcaExe) {
    const r = runTool(orcaExe, ['--version']);
    orcaOk = !r.error && r.status === 0;
    orcaDetail = orcaOk ? `${orcaExe} | ${(r.stdout || r.stderr || '').trim()}` : `${orcaExe} (exit ${r.status})`;
  }
  optional.push({
    id: 'orca',
    label: 'Orca CLI（自动换窗）',
    ok: orcaOk,
    detail: orcaDetail,
    hint: orcaOk ? null : '可选：安装 Orca 后可启用自动拉起空白新窗单向交棒；无 Orca 时也可手动开新窗执行。',
  });

  // Optional 3: DeepSeek Harness CLI
  const dshNames = process.platform === 'win32'
    ? ['dsh.exe', 'dsh.cmd', 'dsh.bat']
    : ['dsh'];
  const dshExe = findCommandOnPath(dshNames, env);
  let dshOk = false;
  let dshDetail = '未在 PATH 中检测到';
  if (dshExe) {
    const r = runTool(dshExe, ['--version']);
    dshOk = !r.error && r.status === 0;
    dshDetail = dshOk ? `${dshExe} | ${(r.stdout || r.stderr || '').trim()}` : `${dshExe} (exit ${r.status})`;
  }
  optional.push({
    id: 'dsh',
    label: 'DeepSeek Harness CLI（运行轨）',
    ok: dshOk,
    detail: dshDetail,
    hint: dshOk ? null : '可选：若项目需由第 5 角色日常运行，可安装 DeepSeek Harness 并按需挂载 packages/dsh-runtime-guard。',
  });

  const ok = required.every((item) => item.ok);
  return {
    ok,
    platform: process.platform,
    node_version: process.versions.node,
    repo_root: REPO_ROOT,
    required,
    optional,
    plugin: matchedPlugin,
  };
}

function formatReport(report) {
  const lines = [];
  lines.push(`lean-dev 环境自检（平台：${report.platform}，Node：v${report.node_version}）`);
  lines.push('');
  lines.push('[必需项]');
  for (const item of report.required) {
    lines.push(`  ${item.ok ? '[通过]' : '[失败]'} ${item.label}：${item.detail}`);
    if (!item.ok && item.hint) lines.push(`         建议：${item.hint}`);
  }
  lines.push('');
  lines.push('[可选项]');
  for (const item of report.optional) {
    lines.push(`  ${item.ok ? '[已就绪]' : '[未安装/跳过]'} ${item.label}：${item.detail}`);
    if (!item.ok && item.hint) lines.push(`              建议：${item.hint}`);
  }
  lines.push('');
  lines.push(report.ok
    ? '结论：所有必需项检查通过，可正常使用 lean-dev 核心审查与规划流程。'
    : '结论：存在必需项未通过，请先按上面建议修复后重新运行。');
  return lines.join('\n');
}

function isMainModule() {
  if (!process.argv[1]) return false;
  const selfPath = fileURLToPath(import.meta.url);
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(selfPath);
  } catch {
    return path.resolve(process.argv[1]) === selfPath;
  }
}

if (isMainModule()) {
  try {
    const opts = parseCliArgs(process.argv.slice(2));
    const rawReport = runDoctor(opts);
    const report = opts.redact ? redactReport(rawReport) : rawReport;
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    } else {
      process.stdout.write(`${formatReport(report)}\n`);
    }
    process.exit(report.ok ? 0 : 1);
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  }
}
