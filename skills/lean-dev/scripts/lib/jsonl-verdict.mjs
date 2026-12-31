/**
 * Codex JSONL stream parsing, final answer selection, strict verdict checking,
 * error classification, and frontmatter review archiving.
 */
import fs from 'node:fs';
import path from 'node:path';
import { isGitRepo, runGit } from './git-guard.mjs';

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

function extractItemText(item) {
  if (!item || typeof item !== 'object') return '';
  if (typeof item.text === 'string') return item.text;
  if (Array.isArray(item.content)) {
    return item.content
      .map((part) => (typeof part === 'string' ? part : (part && typeof part.text === 'string' ? part.text : '')))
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
    try {
      evt = JSON.parse(line);
    } catch {
      continue;
    }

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
  if (!match) {
    return { ok: false, verdict: null, reason: `Invalid last VERDICT line: "${lines[lines.length - 1].slice(0, 100)}"` };
  }
  const seen = new Set(
    lines
      .map((l) => l.replace(/^`(.*)`$/, '$1').trim().match(/^VERDICT:\s*([A-Z0-9_]+)$/)?.[1])
      .filter(Boolean),
  );
  if (seen.size > 1 || (seen.size === 1 && !seen.has(match[1]))) {
    return { ok: false, verdict: null, reason: `Contradictory VERDICT lines: ${[...seen].join(', ')}` };
  }
  return { ok: true, verdict: match[1], reason: null };
}

export function classifyCodexError(errDetail, status, codexExit) {
  const rawLines = String(errDetail || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const filteredLines = rawLines.filter((l) => !NOISE_LINE_RE.test(l));
  const cleanDetail = (filteredLines.length > 0 ? filteredLines : rawLines).join('\n').trim() || null;

  if (status === 'approved' || status === 'rejected' || status === 'answered') {
    return { error_category: null, clean_detail: cleanDetail };
  }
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

export function archiveReview(repo, info, reviewText) {
  if (!reviewText || !isGitRepo(repo) || runGit(repo, ['check-ignore', '-q', '_reviews/probe.md']).status !== 0) {
    return null;
  }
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
    if (!fs.existsSync(target)) {
      fs.writeFileSync(target, `${header}${reviewText.trim()}\n`, 'utf8');
      return path.posix.join('_reviews', filename);
    }
  }
  return null;
}
