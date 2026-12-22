#!/usr/bin/env node
/**
 * Single-script Codex CLI wrapper for lean-dev v3.9.2 (check & plan only).
 * Features: cross-platform PATH & executable resolution, CODEX_CLI_EXE override,
 * Windows .cmd/.bat safe argument forwarding, platform-aware isolation flags,
 * exe path caching, CODEX_PLAN_MODEL override, two-tier max-rounds guard
 * (--max-rounds 2/5, default 2), default gpt-6.3-astra / high effort, --plan-stdin / --plan-file
 * in-mode review support, unified startup_error META emission, phase-aware JSONL parsing
 * (final_answer vs commentary, turn.failed, task_complete), read-only snapshot guard,
 * two-state verdict parsing, error noise filtering & classification, elapsed_ms tracking,
 * symlink-safe main-module detection, and frontmatter archiving.
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROMPTS_PATH = path.resolve(__dirname, '..', 'references', 'prompts.md');
const MAX_BUFFER_BYTES = 64 * 1024 * 1024;
const VALID_EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max', 'ultra']);
const VALUE_FLAGS = {
  '--repo': 'repo', '--task': 'task', '--focus': 'focus', '--prompt': 'prompt',
  '--prompt-file': 'promptFile', '--plan-file': 'planFile', '--model': 'model',
  '--effort': 'effort', '--resume': 'resume',
};
const BOOL_FLAGS = {
  '--prompt-stdin': 'promptStdin', '--plan-stdin': 'planStdin', '--no-archive': 'noArchive',
  '--skip-git-repo-check': 'skipGitRepoCheck', '--full': 'full',
};
const NOISE_LINE_RE = /codex_models_manager::manager:\s*failed to refresh available models/i;
const TOOL_EXEC_ITEM_TYPES = new Set([
  'command_execution',
  'commandexecution',
  'mcp_tool_call',
  'mcptoolcall',
  'file_change',
  'filechange',
  'web_search',
  'websearch',
  'local_shell_call',
  'function_call',
  'custom_tool_call',
]);

export function getCodexIsolationFlags(platform = process.platform, env = process.env) {
  const flags = ['--ignore-user-config', '--ignore-rules'];
  if (platform === 'win32') {
    const rawSandbox = env?.CODEX_WINDOWS_SANDBOX;
    const winSandbox = rawSandbox === undefined || String(rawSandbox).trim() === ''
      ? 'unelevated'
      : String(rawSandbox).trim().toLowerCase();
    if (winSandbox !== 'unelevated' && winSandbox !== 'elevated') {
      throw new CliError(
        `Invalid CODEX_WINDOWS_SANDBOX "${rawSandbox}". Allowed values: unelevated, elevated.`,
        2,
        'startup_error',
      );
    }
    flags.push('-c', `windows.sandbox="${winSandbox}"`, '-c', 'approval_policy="never"');
  }
  flags.push(
    '-c', 'web_search="disabled"',
    '--disable', 'plugins', '--disable', 'apps', '--disable', 'remote_plugin', '--disable', 'shell_snapshot',
    '--disable', 'browser_use', '--disable', 'computer_use', '--disable', 'skill_search', '--disable', 'multi_agent',
  );
  return flags;
}

export const CODEX_ISOLATION_FLAGS = getCodexIsolationFlags(process.platform, {});

export class CliError extends Error {
  constructor(message, exitCode = 2, category = 'startup_error') {
    super(message);
    this.name = 'CliError';
    this.exitCode = exitCode;
    this.category = category;
  }
}

function die(message, code = 1) {
  process.stderr.write(`${message}\n`);
  process.exit(code);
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
        } catch { /* Skip unreadable entries. */ }
      }
    } else {
      const candidate = path.join(dir, 'codex');
      if (/\.sandbox-bin/i.test(candidate)) continue;
      try {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          fs.accessSync(candidate, fs.constants.X_OK);
          return candidate;
        }
      } catch { /* Skip non-executable entries. */ }
    }
  }
  return null;
}

export function resolveCodexExe({ env = process.env, platform = process.platform } = {}) {
  if (env.CODEX_CLI_EXE?.trim()) return validateCodexPath(env.CODEX_CLI_EXE, 'CODEX_CLI_EXE');

  // Cache is strictly opt-in via CODEX_EXE_CACHE_FILE to avoid trusting shared temp directories.
  const cacheFile = env.CODEX_EXE_CACHE_FILE?.trim() || '';
  if (cacheFile && fs.existsSync(cacheFile)) {
    try {
      const cached = fs.readFileSync(cacheFile, 'utf8').trim();
      if (cached) return validateCodexPath(cached, `cache:${cacheFile}`);
    } catch { /* Cache stale; fall through to PATH / Appx lookup. */ }
  }

  let resolved = findCodexInPath({ env, platform });

  if (!resolved && platform === 'win32') {
    const psCmd = "(Get-AppxPackage -Name 'OpenAI.Codex' | Select-Object -First 1 -ExpandProperty InstallLocation)";
    const ps = spawnSync('powershell.exe', ['-NoProfile', '-Command', psCmd], {
      encoding: 'utf8', shell: false, maxBuffer: MAX_BUFFER_BYTES, env,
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
    } catch { /* Ignore cache write failures. */ }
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

function spawnCodex(codexExe, args, opts = {}) {
  const isScript = /\.(m?js|cjs)$/i.test(codexExe);
  if (isScript) {
    return spawnSync(process.execPath, [codexExe, ...args], {
      ...opts, shell: false, maxBuffer: MAX_BUFFER_BYTES,
    });
  }
  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(codexExe)) {
    const cmdLine = buildWinCmdLine(codexExe, args);
    const comspec = process.env.ComSpec || 'cmd.exe';
    return spawnSync(comspec, ['/d', '/s', '/c', cmdLine], {
      ...opts, shell: false, windowsVerbatimArguments: true, maxBuffer: MAX_BUFFER_BYTES,
    });
  }
  return spawnSync(codexExe, args, {
    ...opts, shell: false, maxBuffer: MAX_BUFFER_BYTES,
  });
}

function runGit(repo, args, check = false) {
  const res = spawnSync('git', ['--no-optional-locks', '-C', repo, ...args], { shell: false, maxBuffer: MAX_BUFFER_BYTES });
  if (res.error) throw new CliError(`git failed: ${res.error.message}`, 2, 'startup_error');
  const out = {
    status: res.status ?? -1,
    stdout: Buffer.isBuffer(res.stdout) ? res.stdout : Buffer.from(res.stdout || ''),
    stderr: (res.stderr ? res.stderr.toString('utf8') : '').trim(),
  };
  if (check && out.status !== 0) throw new CliError(`git ${args.join(' ')} failed: ${out.stderr}`, 2, 'startup_error');
  return out;
}

function isGitRepo(repo) {
  const r = runGit(repo, ['rev-parse', '--is-inside-work-tree']);
  return r.status === 0 && r.stdout.toString('utf8').trim() === 'true';
}

export function snapshotRepo(repo, skipGitRepoCheck) {
  if (!isGitRepo(repo)) {
    if (skipGitRepoCheck) return { skipped: true, hash: null, entries: {} };
    throw new CliError(`Not inside a Git repository: ${repo} (pass --skip-git-repo-check to override).`, 2, 'startup_error');
  }
  const hasher = crypto.createHash('sha256');
  const entries = {};
  for (const [label, args] of [
    ['status', ['-c', 'core.quotePath=false', 'status', '--porcelain=v1', '-z']],
    ['diff', ['diff', '--no-ext-diff']],
    ['diff_cached', ['diff', '--cached', '--no-ext-diff']],
  ]) {
    const out = runGit(repo, args, true);
    hasher.update(`${label}:${out.stdout.length}\n`).update(out.stdout);
    entries[label] = crypto.createHash('sha256').update(out.stdout).digest('hex');
  }
  const untracked = runGit(repo, ['-c', 'core.quotePath=false', 'ls-files', '--others', '--exclude-standard', '-z'], true);
  const rels = [...new Set(untracked.stdout.toString('utf8').split('\0').filter(Boolean))].sort();
  hasher.update(`untracked:${rels.length}\n`);
  for (const rel of rels) {
    const full = path.resolve(repo, rel);
    const key = `file:${rel}`;
    try {
      const st = fs.lstatSync(full);
      if (st.isSymbolicLink()) {
        const target = fs.readlinkSync(full);
        hasher.update(`sym:${rel}->${target}\n`);
        entries[key] = `sym:${target}`;
      } else if (st.isFile()) {
        const buf = fs.readFileSync(full);
        const fhash = crypto.createHash('sha256').update(buf).digest('hex');
        hasher.update(`file:${rel}:${buf.length}:${fhash}\n`);
        entries[key] = `file:${buf.length}:${fhash}`;
      } else {
        hasher.update(`other:${rel}\n`);
        entries[key] = 'other';
      }
    } catch {
      hasher.update(`missing:${rel}\n`);
      entries[key] = 'missing';
    }
  }
  return { skipped: false, hash: hasher.digest('hex'), entries };
}

export function diffSnapshots(beforeSnap, afterSnap, limit = 20) {
  if (!beforeSnap || !afterSnap || beforeSnap.skipped || afterSnap.skipped) return [];
  const before = beforeSnap.entries || {};
  const after = afterSnap.entries || {};
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  const changed = [];
  for (const k of keys) {
    if (before[k] !== after[k]) {
      changed.push(k);
      if (changed.length >= limit) break;
    }
  }
  return changed;
}

export function renderPrompt(opts, basePrompt, promptsPath = PROMPTS_PATH) {
  let body = basePrompt;
  if (body === undefined) {
    if (!fs.existsSync(promptsPath)) throw new CliError(`Prompts file not found: ${promptsPath}`, 2, 'startup_error');
    const raw = fs.readFileSync(promptsPath, 'utf8');
    const [start, end] = ['<!-- PROMPT:plan:START -->', '<!-- PROMPT:plan:END -->'];
    const [s, e] = [raw.indexOf(start), raw.indexOf(end)];
    if (s === -1 || e === -1 || e <= s) throw new CliError(`Prompt "plan" not found in ${promptsPath}`, 2, 'startup_error');
    body = raw.slice(s + start.length, e).trim().replace(/^```[^\r\n]*\r?\n([\s\S]*?)\r?\n```$/, '$1').trim();
  }
  body = body.split('<TASK>').join(opts.task);
  const extras = [];
  const maxRounds = opts.maxRounds ?? 2;
  if (opts.planText && opts.planText.trim()) {
    extras.push(`[Plan Under Review — Inline Plan Text]\n${opts.planText.trim()}`);
  }
  if (opts.resume) {
    const finalNote = opts.round === maxRounds
      ? '\n- FINAL ROUND: This is the final round under the current task difficulty cap; if any blocking item remains unresolved, clearly state the exact disagreement for user adjudication.'
      : '';
    extras.push(`[Re-Review Context — Round ${opts.round}/${maxRounds} Scope Lock]\n- Task: ${opts.task}, Round: ${opts.round}/${maxRounds}.\n- Verify ONLY whether all prior blocking items are closed and whether the revision introduces any NEW hard blocker under the 4 blocking criteria (broken main-flow/persistent state, live data loss/PII leak, broken contract/tests/DSH handover, or avoiding Top output-quality defects).\n- Do NOT open new non-blocking edge-case battles.${finalNote}`);
  }
  if (opts.focus) extras.push(`[Scope / Focus]\n${opts.focus.trim()}`);
  return extras.length > 0 ? `${body}\n\n${extras.join('\n\n')}` : body;
}

export function parseArgs(argv, { readStdin = true } = {}) {
  const opts = {
    mode: 'plan', repo: '', task: 'plan', round: 1, maxRounds: 2,
    focus: undefined, prompt: undefined, promptFile: undefined, promptStdin: false,
    planFile: undefined, planStdin: false,
    model: getDefaultModel(), effort: undefined, resume: undefined,
    timeoutSec: 600, noArchive: false, skipGitRepoCheck: false, full: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 < argv.length) return argv[++i];
      throw new CliError(`Missing value for ${arg}`, 2, 'startup_error');
    };
    if (VALUE_FLAGS[arg]) opts[VALUE_FLAGS[arg]] = next();
    else if (BOOL_FLAGS[arg]) opts[BOOL_FLAGS[arg]] = true;
    else if (arg === '--round' || arg === '--max-rounds' || arg === '--timeout') {
      const n = Number(next());
      const isIntFlag = arg === '--round' || arg === '--max-rounds';
      if (isIntFlag ? (!Number.isInteger(n) || n <= 0) : (!Number.isFinite(n) || n <= 0)) {
        throw new CliError(`Invalid ${arg}: ${n}`, 2, 'startup_error');
      }
      if (arg === '--round') opts.round = n;
      else if (arg === '--max-rounds') opts.maxRounds = n;
      else opts.timeoutSec = n;
    } else {
      throw new CliError(`Unknown argument: ${arg}`, 2, 'startup_error');
    }
  }
  if (!opts.repo) throw new CliError('Missing required --repo <dir>.', 2, 'startup_error');
  opts.repo = path.resolve(opts.repo);
  if (!fs.existsSync(opts.repo) || !fs.statSync(opts.repo).isDirectory()) {
    throw new CliError(`--repo is not a directory: ${opts.repo}`, 2, 'startup_error');
  }
  if (opts.maxRounds !== 2 && opts.maxRounds !== 5) {
    throw new CliError(
      `Invalid --max-rounds (${opts.maxRounds}). Allowed values: 2 (default) or 5 (approved escalation).`,
      2,
      'startup_error',
    );
  }
  if (opts.round > opts.maxRounds) {
    throw new CliError(
      `Review round (${opts.round}) exceeds --max-rounds (${opts.maxRounds}); stop and escalate unresolved items to the user.`,
      2,
      'startup_error',
    );
  }
  if (opts.resume !== undefined && !opts.resume.trim()) {
    throw new CliError('--resume <thread_id> must not be empty.', 2, 'startup_error');
  }
  opts.effort = opts.effort || 'high';
  if (!VALID_EFFORTS.has(opts.effort)) throw new CliError(`Invalid --effort "${opts.effort}".`, 2, 'startup_error');
  if ([opts.prompt !== undefined, opts.promptFile !== undefined, opts.promptStdin].filter(Boolean).length > 1) {
    throw new CliError('Specify at most one of --prompt, --prompt-file, or --prompt-stdin.', 2, 'startup_error');
  }
  if (opts.planFile !== undefined && opts.planStdin) {
    throw new CliError('Specify at most one of --plan-file or --plan-stdin.', 2, 'startup_error');
  }
  if ((opts.planFile !== undefined || opts.planStdin) && (opts.prompt !== undefined || opts.promptFile !== undefined || opts.promptStdin)) {
    throw new CliError('Do not combine --plan-file/--plan-stdin with --prompt/--prompt-file/--prompt-stdin.', 2, 'startup_error');
  }
  let customPrompt = opts.prompt;
  if (opts.promptFile !== undefined) {
    const f = path.resolve(opts.promptFile);
    if (!fs.existsSync(f)) throw new CliError(`--prompt-file not found: ${f}`, 2, 'startup_error');
    customPrompt = fs.readFileSync(f, 'utf8');
  } else if (opts.promptStdin && readStdin) customPrompt = fs.readFileSync(0, 'utf8');
  if (customPrompt !== undefined && !customPrompt.trim()) throw new CliError('Prompt text is empty.', 2, 'startup_error');
  let planText;
  if (opts.planFile !== undefined) {
    const pf = path.resolve(opts.planFile);
    if (!fs.existsSync(pf)) throw new CliError(`--plan-file not found: ${pf}`, 2, 'startup_error');
    planText = fs.readFileSync(pf, 'utf8');
  } else if (opts.planStdin && readStdin) planText = fs.readFileSync(0, 'utf8');
  if (planText !== undefined && !planText.trim()) throw new CliError('Plan text is empty.', 2, 'startup_error');
  return { ...opts, customPrompt, planText };
}

function extractItemText(item) {
  if (!item || typeof item !== 'object') return '';
  if (typeof item.text === 'string') return item.text;
  if (Array.isArray(item.content)) {
    return item.content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part.text === 'string') return part.text;
        return '';
      })
      .join('');
  }
  return '';
}

function extractTaskCompleteError(tc) {
  const err = tc?.error;
  if (!err) return '';
  if (typeof err === 'string') return err.trim();
  const parts = [];
  if (typeof err.message === 'string' && err.message.trim()) parts.push(err.message.trim());
  const info = err.codex_error_info;
  if (typeof info === 'string' && info.trim()) {
    if (!parts.some((p) => p.includes(info.trim()))) parts.push(info.trim());
  } else if (info && typeof info === 'object') {
    const infoStr = JSON.stringify(info);
    if (infoStr && infoStr !== '{}') parts.push(infoStr);
  }
  if (parts.length === 0) {
    const fallback = JSON.stringify(err);
    return fallback && fallback !== '{}' ? fallback : 'task_complete error';
  }
  return parts.join(' | ');
}

export function parseCodexJsonl(stdoutText) {
  let threadId = null;
  let lastFinalAnswer = '';
  let lastUntaggedAgentMessage = '';
  let lastCommentary = '';
  let sawToolAfterLastAgentMessage = false;
  let turnFailed = false;
  let taskCompleteFailed = false;
  const errors = [];

  for (const rawLine of String(stdoutText || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith('{')) continue;
    let evt;
    try { evt = JSON.parse(line); } catch { continue; }

    if (evt.type === 'thread.started' && evt.thread_id) {
      threadId = evt.thread_id;
    } else if (evt.type === 'session_meta' && evt.payload?.id && !threadId) {
      threadId = evt.payload.id;
    } else if (evt.type === 'error') {
      const msg = evt.message || evt.error?.message;
      if (msg) errors.push(String(msg));
    } else if (evt.type === 'turn.failed') {
      turnFailed = true;
      const msg = evt.error?.message || evt.message || (evt.error ? JSON.stringify(evt.error) : 'turn.failed');
      if (msg) errors.push(String(msg));
    } else if (evt.type === 'task_complete' || (evt.type === 'event_msg' && evt.payload?.type === 'task_complete')) {
      const tc = evt.type === 'task_complete' ? evt : evt.payload;
      const tcErr = extractTaskCompleteError(tc);
      if (tcErr) {
        taskCompleteFailed = true;
        errors.push(tcErr);
      }
    } else if (evt.type === 'item.completed' || (evt.type === 'event_msg' && evt.payload?.type === 'item_completed')) {
      const item = evt.type === 'item.completed' ? evt.item : evt.payload?.item;
      if (!item || typeof item !== 'object') continue;
      const itemType = String(item.type || '').toLowerCase();
      if (itemType === 'agent_message') {
        const text = extractItemText(item);
        const phase = typeof item.phase === 'string' ? item.phase.trim().toLowerCase() : '';
        if (phase === 'final_answer') {
          lastFinalAnswer = text;
          sawToolAfterLastAgentMessage = false;
        } else if (phase === 'commentary') {
          lastCommentary = text;
        } else {
          lastUntaggedAgentMessage = text;
          sawToolAfterLastAgentMessage = false;
        }
      } else if (itemType === 'error') {
        const msg = item.message || extractItemText(item);
        if (msg) errors.push(String(msg));
      } else if (TOOL_EXEC_ITEM_TYPES.has(itemType)) {
        sawToolAfterLastAgentMessage = true;
      }
    }
  }

  const lastAgentMessage = lastFinalAnswer || (!sawToolAfterLastAgentMessage ? lastUntaggedAgentMessage : '');
  return {
    threadId,
    lastAgentMessage,
    lastFinalAnswer,
    lastUntaggedAgentMessage,
    lastCommentary,
    sawToolAfterLastAgentMessage,
    turnFailed,
    taskCompleteFailed,
    errors,
  };
}

export function selectFinalText(parsed, outFileText = '') {
  const finalAns = String(parsed?.lastFinalAnswer || '').trim();
  if (finalAns) return finalAns;
  const commentary = String(parsed?.lastCommentary || '').trim();
  const untagged = String(parsed?.lastUntaggedAgentMessage || '').trim();
  if (commentary && !untagged) return '';
  if (!parsed?.sawToolAfterLastAgentMessage) {
    return String(outFileText || untagged || '').trim();
  }
  return '';
}

export function parseStrictVerdict(reviewText) {
  const trimmed = String(reviewText || '').trim();
  if (!trimmed) return { ok: false, verdict: null, reason: 'Empty review output.' };
  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const last = lines[lines.length - 1].replace(/^`(.*)`$/, '$1').trim();
  const match = last.match(/^VERDICT:\s*(APPROVE|REJECT)$/);
  if (!match) return { ok: false, verdict: null, reason: `Invalid last VERDICT line: "${lines[lines.length - 1].slice(0, 100)}"` };
  const seen = new Set(lines.map((l) => l.replace(/^`(.*)`$/, '$1').trim().match(/^VERDICT:\s*([A-Z0-9_]+)$/)?.[1]).filter(Boolean));
  if (seen.size > 1 || (seen.size === 1 && !seen.has(match[1]))) return { ok: false, verdict: null, reason: `Contradictory VERDICT lines: ${[...seen].join(', ')}` };
  return { ok: true, verdict: match[1], reason: null };
}

export function classifyCodexError(errDetail, status, codexExit) {
  const rawLines = String(errDetail || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const filteredLines = rawLines.filter((l) => !NOISE_LINE_RE.test(l));
  const cleanDetail = (filteredLines.length > 0 ? filteredLines : rawLines).join('\n').trim() || null;

  if (status === 'approved' || status === 'rejected') return { error_category: null, clean_detail: cleanDetail };
  if (status === 'guard_failed') return { error_category: 'guard_failed', clean_detail: cleanDetail };
  if (status === 'invalid_verdict') return { error_category: 'invalid_verdict', clean_detail: cleanDetail };
  if (status === 'missing_final_answer') return { error_category: 'missing_final_answer', clean_detail: cleanDetail };
  if (status === 'startup_error') return { error_category: 'startup_error', clean_detail: cleanDetail };

  const text = cleanDetail || '';
  if (/quota|rate[_\s-]?limit|usage[_\s-]?limit|hit your usage limit|usage_limit_exceeded|insufficient[_\s-]?quota|limit[_\s-]?reached|exceeded your|429/i.test(text)) {
    return { error_category: 'quota_exhausted', clean_detail: cleanDetail };
  }
  if (/unauthoriz|not logged in|login required|authentication|invalid.*token|expired.*token|401\b/i.test(text)) {
    return { error_category: 'auth_required', clean_detail: cleanDetail };
  }
  if (/model.*not found|unknown model|unsupported model|model_not_found|does not exist/i.test(text)) {
    return { error_category: 'model_unavailable', clean_detail: cleanDetail };
  }
  if (/ETIMEDOUT|timed out|timeout/i.test(text)) {
    return { error_category: 'timeout', clean_detail: cleanDetail };
  }
  if (status === 'engine_error' || (codexExit !== 0 && codexExit !== undefined)) {
    return { error_category: 'engine_error', clean_detail: cleanDetail };
  }
  return { error_category: null, clean_detail: cleanDetail };
}

export function buildCodexArgs(opts, outFile, platform = process.platform, env = process.env) {
  const isolationFlags = getCodexIsolationFlags(platform, env);
  const tail = ['-c', `model_reasoning_effort="${opts.effort}"`, ...isolationFlags, '--json', '-o', outFile, ...(opts.skipGitRepoCheck ? ['--skip-git-repo-check'] : []), '-'];
  return opts.resume ? ['exec', 'resume', opts.resume, '-m', opts.model, '-c', 'sandbox_mode="read-only"', ...tail] : ['exec', '-m', opts.model, '-s', 'read-only', '-C', opts.repo, ...tail];
}

export function archiveReview(repo, info, reviewText) {
  if (!reviewText || !isGitRepo(repo) || runGit(repo, ['check-ignore', '-q', '_reviews/probe.md']).status !== 0) return null;
  const tracked = runGit(repo, ['ls-files', '--', '_reviews']);
  if (tracked.status !== 0 || tracked.stdout.length > 0) return null;
  const safeTask = String(info.task).replace(/[^A-Za-z0-9._-]+/g, '_');
  const dir = path.join(repo, '_reviews');
  fs.mkdirSync(dir, { recursive: true });
  const maxRoundsLine = info.max_rounds !== undefined ? `max_rounds: ${info.max_rounds}\n` : '';
  const warnLine = info.guard_warning ? `guard_warning: ${info.guard_warning}\n` : '';
  const header = `---\nengine: codex\nmode: plan\ntask: ${info.task}\nround: ${info.round}\n${maxRoundsLine}model: ${info.model}\neffort: ${info.effort}\nelapsed_ms: ${info.elapsed_ms}\nthread_id: ${info.thread_id || ''}\nverdict: ${info.verdict || ''}\n${warnLine}timestamp: ${new Date().toISOString()}\n---\n\n`;
  for (let a = 1; a <= 99; a += 1) {
    const filename = `plan-${safeTask}-r${info.round}-a${a}.md`;
    const target = path.join(dir, filename);
    if (!fs.existsSync(target)) { fs.writeFileSync(target, `${header}${reviewText.trim()}\n`, 'utf8'); return path.posix.join('_reviews', filename); }
  }
  return null;
}

function runCheck() {
  let exe;
  try { exe = resolveCodexExe(); } catch (err) { process.stdout.write(`${JSON.stringify({ ok: false, error: err.message })}\n`); process.exit(1); }
  const ver = spawnCodex(exe, ['--version'], { encoding: 'utf8' });
  const login = spawnCodex(exe, ['login', 'status'], { encoding: 'utf8' });
  const cachePath = path.join(os.homedir(), '.codex', 'models_cache.json');
  const planModel = getDefaultModel();
  const models = { [planModel]: false };
  let present = false; let cacheErr;
  if (fs.existsSync(cachePath)) {
    present = true;
    try { models[planModel] = new Set((JSON.parse(fs.readFileSync(cachePath, 'utf8')).models || []).map((m) => m?.slug).filter(Boolean)).has(planModel); } catch (e) { cacheErr = e.message; }
  }
  const ok = !ver.error && ver.status === 0 && !login.error && login.status === 0;
  const out = { ok, codex_exe: exe, version: `${ver.stdout || ''}\n${ver.stderr || ''}`.trim(), version_exit_code: ver.status ?? -1, login_status: `${login.stdout || ''}\n${login.stderr || ''}`.trim(), login_exit_code: login.status ?? -1, models_cache_present: present, models, ...(cacheErr ? { models_cache_error: cacheErr } : {}) };
  process.stdout.write(`${JSON.stringify(out)}\n`); process.exit(ok ? 0 : 1);
}

function inferPreParseMeta(argv) {
  const readFlag = (name) => {
    const idx = argv.indexOf(name);
    return idx !== -1 && idx + 1 < argv.length ? argv[idx + 1] : undefined;
  };
  const roundRaw = Number(readFlag('--round'));
  const maxRoundsRaw = Number(readFlag('--max-rounds'));
  const planSource = argv.includes('--plan-stdin')
    ? 'stdin'
    : (argv.includes('--plan-file')
      ? 'file'
      : ((argv.includes('--prompt') || argv.includes('--prompt-file') || argv.includes('--prompt-stdin')) ? 'custom_prompt' : 'repo'));
  return {
    model: readFlag('--model') || getDefaultModel(),
    effort: readFlag('--effort') || 'high',
    task: readFlag('--task') || 'plan',
    planSource,
    round: Number.isInteger(roundRaw) && roundRaw > 0 ? roundRaw : 1,
    maxRounds: Number.isInteger(maxRoundsRaw) && maxRoundsRaw > 0 ? maxRoundsRaw : 2,
    resume: readFlag('--resume') || null,
  };
}

function runPlanReview(argv) {
  const t0 = Date.now();
  let opts;
  let exe;
  let promptText;
  let beforeSnap;

  let codexArgs;
  try {
    opts = parseArgs(argv);
    exe = resolveCodexExe();
    promptText = renderPrompt(opts, opts.customPrompt);
    codexArgs = buildCodexArgs(opts, path.join(os.tmpdir(), 'codex-args-check.md'));
    beforeSnap = snapshotRepo(opts.repo, opts.skipGitRepoCheck);
  } catch (err) {
    const base = opts || inferPreParseMeta(argv);
    const planSource = opts
      ? (opts.planStdin ? 'stdin' : (opts.planFile ? 'file' : (opts.customPrompt !== undefined ? 'custom_prompt' : 'repo')))
      : base.planSource;
    const rawMsg = err instanceof Error ? err.message : String(err);
    const category = err instanceof CliError ? err.category : 'startup_error';
    const exitCode = err instanceof CliError ? err.exitCode : 2;
    const { clean_detail: cleanDetail } = classifyCodexError(rawMsg, 'startup_error', undefined);
    const meta = {
      engine: 'codex',
      mode: 'plan',
      model: base.model,
      effort: base.effort,
      task: base.task,
      plan_source: planSource,
      round: base.round,
      max_rounds: base.maxRounds,
      cap_reached: false,
      elapsed_ms: Date.now() - t0,
      thread_id: base.resume || null,
      codex_exit_code: null,
      snapshot_skipped: null,
      working_tree_unchanged: null,
      changed_files: [],
      review_status: 'startup_error',
      verdict: null,
      verdict_error: null,
      archive_path: null,
      error_category: category,
      error_detail: cleanDetail || rawMsg,
      had_final_answer: false,
      commentary_preview: null,
    };
    process.stdout.write(`CODEX_REVIEW_META=${JSON.stringify(meta)}\n`);
    process.stderr.write(`${cleanDetail || rawMsg}\n`);
    process.exit(exitCode);
  }

  const outFile = path.join(os.tmpdir(), `codex-review-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.md`);
  let res;
  let afterSnap;
  let outFileText = '';
  let parsed = parseCodexJsonl('');
  try {
    codexArgs = buildCodexArgs(opts, outFile);
    res = spawnCodex(exe, codexArgs, {
      cwd: opts.repo,
      input: promptText,
      encoding: 'utf8',
      timeout: Math.round(opts.timeoutSec * 1000),
    });
    parsed = parseCodexJsonl(res.stdout || '');
    if (fs.existsSync(outFile)) outFileText = fs.readFileSync(outFile, 'utf8').trim();
  } finally {
    if (fs.existsSync(outFile)) try { fs.unlinkSync(outFile); } catch {}
    afterSnap = snapshotRepo(opts.repo, opts.skipGitRepoCheck);
  }

  const elapsedMs = Date.now() - t0;
  const codexExit = res?.error ? -1 : (res?.status ?? -1);
  const unchanged = beforeSnap.skipped || afterSnap.skipped ? null : beforeSnap.hash === afterSnap.hash;
  const changedFiles = unchanged === false ? diffSnapshots(beforeSnap, afterSnap) : [];
  const threadId = parsed.threadId || opts.resume || null;

  const finalText = selectFinalText(parsed, outFileText);
  const hadFinalAnswer = Boolean(finalText);
  const trimmedCommentary = String(parsed.lastCommentary || '').trim();
  const commentaryPreview = trimmedCommentary ? trimmedCommentary.slice(0, 200) : null;

  let status = 'engine_error';
  let verdict = null;
  let verdictErr = null;
  let exitCode = (codexExit !== 0 && codexExit !== -1) ? codexExit : 1;

  if (unchanged === false) {
    status = 'guard_failed';
    exitCode = 4;
  } else if (codexExit !== 0 || Boolean(res?.error) || parsed.turnFailed || parsed.taskCompleteFailed || (parsed.errors.length > 0 && !parsed.lastFinalAnswer)) {
    status = 'engine_error';
    exitCode = (codexExit !== 0 && codexExit !== -1) ? codexExit : 1;
  } else if (!finalText) {
    status = 'missing_final_answer';
    exitCode = 5;
  } else {
    const v = parseStrictVerdict(finalText);
    if (!v.ok) {
      verdictErr = v.reason;
      status = 'invalid_verdict';
      exitCode = 3;
    } else {
      verdict = v.verdict;
      status = verdict === 'APPROVE' ? 'approved' : 'rejected';
      exitCode = 0;
    }
  }

  const archiveText = status === 'guard_failed'
    ? (finalText || outFileText || parsed.lastAgentMessage || '').trim()
    : finalText;
  const shouldArchive = !opts.noArchive && !beforeSnap.skipped && Boolean(archiveText)
    && (status === 'approved' || status === 'rejected' || status === 'invalid_verdict' || status === 'guard_failed');

  const archivePath = shouldArchive
    ? archiveReview(opts.repo, {
      task: opts.task,
      round: opts.round,
      max_rounds: opts.maxRounds,
      model: opts.model,
      effort: opts.effort,
      elapsed_ms: elapsedMs,
      thread_id: threadId,
      verdict,
      guard_warning: unchanged === false ? 'working_tree_changed' : undefined,
    }, archiveText)
    : null;

  let rawErrDetail = res?.error?.message || [res?.stderr, ...parsed.errors].filter(Boolean).join('\n').trim() || null;
  if (status === 'missing_final_answer' && !rawErrDetail) {
    rawErrDetail = trimmedCommentary
      ? 'Codex exited 0 with commentary only and no final_answer message.'
      : 'Codex exited 0 without producing a final_answer message.';
  }
  const { error_category: errorCategory, clean_detail: errDetail } = classifyCodexError(rawErrDetail, status, codexExit);
  const capReached = status === 'rejected' && opts.round >= opts.maxRounds;
  const planSource = opts.planStdin ? 'stdin' : (opts.planFile ? 'file' : (opts.customPrompt !== undefined ? 'custom_prompt' : 'repo'));

  const meta = {
    engine: 'codex',
    mode: 'plan',
    model: opts.model,
    effort: opts.effort,
    task: opts.task,
    plan_source: planSource,
    round: opts.round,
    max_rounds: opts.maxRounds,
    cap_reached: capReached,
    elapsed_ms: elapsedMs,
    thread_id: threadId,
    codex_exit_code: codexExit,
    snapshot_skipped: beforeSnap.skipped || afterSnap.skipped,
    working_tree_unchanged: unchanged,
    changed_files: changedFiles,
    review_status: status,
    verdict,
    verdict_error: verdictErr,
    archive_path: archivePath,
    error_category: errorCategory,
    error_detail: errDetail,
    had_final_answer: hadFinalAnswer,
    commentary_preview: commentaryPreview,
  };
  process.stdout.write(`CODEX_REVIEW_META=${JSON.stringify(meta)}\n`);
  const bodyOut = status === 'approved' && !opts.full
    ? (archivePath ? `archive: ${archivePath}\nVERDICT: APPROVE` : 'VERDICT: APPROVE')
    : finalText;
  process.stdout.write(`=== REVIEW OUTPUT ===\n${bodyOut}\n`);
  if (exitCode === 4) {
    const listStr = changedFiles.length > 0 ? `: ${changedFiles.join(', ')}` : '';
    die(`Working tree changed during read-only Codex review${listStr}`, 4);
  }
  if (exitCode === 3) {
    if (verdictErr) process.stderr.write(`${verdictErr}\n`);
    process.exit(3);
  }
  if (exitCode !== 0) {
    if (errDetail) process.stderr.write(`${errDetail}\n`);
    process.exit(exitCode);
  }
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
  const [, , cmd, ...rest] = process.argv;
  try {
    if (!cmd || cmd === '-h' || cmd === '--help') {
      process.stdout.write('Usage: node codex-review.mjs <check|plan> --repo <dir> [--task <id>] [--round <n>] [--max-rounds <2|5>] [--effort high] [--plan-stdin | --plan-file <path>] [--focus <text>] [--resume <id>] [--model <slug>] [--full]\n');
      process.exit(cmd ? 0 : 2);
    } else if (cmd === 'check') {
      if (rest.length > 0) die(`Unknown arguments for check: ${rest.join(' ')}`, 2);
      runCheck();
    } else if (cmd === 'plan') {
      runPlanReview(rest);
    } else {
      die(`Unknown subcommand: ${cmd}`, 2);
    }
  } catch (err) {
    die(err instanceof Error ? err.message : String(err), 1);
  }
}
