#!/usr/bin/env node
/**
 * Cross-platform thin CLI entry and orchestrator for lean-dev v4.0 (check, plan, ask, review & redteam).
 * Re-exports all 17 public symbols from modular lib/* helpers for full backward & doctor.mjs compatibility.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildWinCmdLine,
  CliError,
  findCodexInPath,
  getDefaultModel,
  resolveCodexExe,
  runCheck,
  spawnCodex,
} from './lib/codex-bin.mjs';
import { diffSnapshots, snapshotRepo } from './lib/git-guard.mjs';
import {
  archiveReview,
  classifyCodexError,
  parseCodexJsonl,
  parseStrictVerdict,
  selectFinalText,
} from './lib/jsonl-verdict.mjs';
import {
  buildCodexArgs,
  CODEX_ISOLATION_FLAGS,
  getCodexIsolationFlags,
  inferPreParseMeta,
  parseArgs,
  renderPrompt,
  resolvePlanSource,
} from './lib/prompt-args.mjs';

export {
  archiveReview,
  buildCodexArgs,
  buildWinCmdLine,
  classifyCodexError,
  CliError,
  CODEX_ISOLATION_FLAGS,
  diffSnapshots,
  findCodexInPath,
  getCodexIsolationFlags,
  getDefaultModel,
  parseArgs,
  parseCodexJsonl,
  parseStrictVerdict,
  renderPrompt,
  resolveCodexExe,
  selectFinalText,
  snapshotRepo,
};

const REVIEW_MODES = new Set(['plan', 'ask', 'review', 'redteam']);

function die(message, code = 1) {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

function emitStartupError(mode, argv, opts, err, elapsedMs) {
  const base = opts || inferPreParseMeta(argv, mode);
  const planSource = resolvePlanSource(opts, base.planSource);
  const rawMsg = err instanceof Error ? err.message : String(err);
  const category = err instanceof CliError ? err.category : 'startup_error';
  const exitCode = err instanceof CliError ? err.exitCode : 2;
  const { clean_detail: cleanDetail } = classifyCodexError(rawMsg, 'startup_error', undefined);
  const meta = {
    engine: 'codex',
    mode,
    model: base.model,
    effort: base.effort,
    task: base.task,
    plan_source: planSource,
    round: base.round,
    max_rounds: base.maxRounds,
    cap_reached: false,
    elapsed_ms: elapsedMs,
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

function evaluateReviewOutcome({ mode, res, parsed, finalText, unchanged }) {
  const codexExit = res?.error ? -1 : (res?.status ?? -1);
  if (unchanged === false) {
    return { status: 'guard_failed', verdict: null, verdictErr: null, exitCode: 4, codexExit };
  }
  if (
    codexExit !== 0
    || Boolean(res?.error)
    || parsed.turnFailed
    || parsed.taskCompleteFailed
    || (parsed.errors.length > 0 && !parsed.lastFinalAnswer)
  ) {
    return {
      status: 'engine_error',
      verdict: null,
      verdictErr: null,
      exitCode: (codexExit !== 0 && codexExit !== -1) ? codexExit : 1,
      codexExit,
    };
  }
  if (!finalText) {
    return { status: 'missing_final_answer', verdict: null, verdictErr: null, exitCode: 5, codexExit };
  }
  if (mode === 'ask') {
    return { status: 'answered', verdict: null, verdictErr: null, exitCode: 0, codexExit };
  }
  const checked = parseStrictVerdict(finalText);
  if (!checked.ok) {
    return { status: 'invalid_verdict', verdict: null, verdictErr: checked.reason, exitCode: 3, codexExit };
  }
  return {
    status: checked.verdict === 'APPROVE' ? 'approved' : 'rejected',
    verdict: checked.verdict,
    verdictErr: null,
    exitCode: 0,
    codexExit,
  };
}

function runReview(mode, argv) {
  const isOneShot = mode !== 'plan';
  const t0 = Date.now();
  let opts;
  let exe;
  let promptText;
  let beforeSnap;

  try {
    opts = parseArgs(argv, { mode });
    exe = resolveCodexExe();
    promptText = renderPrompt(opts, opts.customPrompt);
    buildCodexArgs(opts, path.join(os.tmpdir(), 'codex-args-check.md'));
    beforeSnap = snapshotRepo(opts.repo, opts.skipGitRepoCheck);
  } catch (err) {
    emitStartupError(mode, argv, opts, err, Date.now() - t0);
    return;
  }

  const outFile = path.join(os.tmpdir(), `codex-review-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.md`);
  let res;
  let afterSnap;
  let outFileText = '';
  let parsed = parseCodexJsonl('');
  try {
    res = spawnCodex(exe, buildCodexArgs(opts, outFile), {
      cwd: opts.repo,
      input: promptText,
      encoding: 'utf8',
      timeout: Math.round(opts.timeoutSec * 1000),
    });
    parsed = parseCodexJsonl(res.stdout || '');
    if (fs.existsSync(outFile)) outFileText = fs.readFileSync(outFile, 'utf8').trim();
  } finally {
    if (fs.existsSync(outFile)) {
      try { fs.unlinkSync(outFile); } catch {}
    }
    afterSnap = snapshotRepo(opts.repo, opts.skipGitRepoCheck);
  }

  const elapsedMs = Date.now() - t0;
  const unchanged = beforeSnap.skipped || afterSnap.skipped ? null : beforeSnap.hash === afterSnap.hash;
  const changedFiles = unchanged === false ? diffSnapshots(beforeSnap, afterSnap) : [];
  const threadId = parsed.threadId || opts.resume || null;
  const finalText = selectFinalText(parsed, outFileText);
  const trimmedCommentary = String(parsed.lastCommentary || '').trim();
  const commentaryPreview = trimmedCommentary ? trimmedCommentary.slice(0, 200) : null;
  const outcome = evaluateReviewOutcome({ mode, res, parsed, finalText, unchanged });

  const archiveText = outcome.status === 'guard_failed'
    ? (finalText || outFileText || parsed.lastAgentMessage || '').trim()
    : finalText;
  const shouldArchive = !isOneShot && !opts.noArchive && !beforeSnap.skipped && Boolean(archiveText)
    && (outcome.status === 'approved' || outcome.status === 'rejected' || outcome.status === 'invalid_verdict' || outcome.status === 'guard_failed');

  const archivePath = shouldArchive
    ? archiveReview(opts.repo, {
      task: opts.task,
      round: opts.round,
      max_rounds: opts.maxRounds,
      model: opts.model,
      effort: opts.effort,
      elapsed_ms: elapsedMs,
      thread_id: threadId,
      verdict: outcome.verdict,
      guard_warning: unchanged === false ? 'working_tree_changed' : undefined,
    }, archiveText)
    : null;

  let rawErrDetail = res?.error?.message || [res?.stderr, ...parsed.errors].filter(Boolean).join('\n').trim() || null;
  if (outcome.status === 'missing_final_answer' && !rawErrDetail) {
    rawErrDetail = trimmedCommentary
      ? 'Codex exited 0 with commentary only and no final_answer message.'
      : 'Codex exited 0 without producing a final_answer message.';
  }
  const { error_category: errorCategory, clean_detail: errDetail } = classifyCodexError(rawErrDetail, outcome.status, outcome.codexExit);

  const meta = {
    engine: 'codex',
    mode,
    model: opts.model,
    effort: opts.effort,
    task: opts.task,
    plan_source: resolvePlanSource(opts, 'repo'),
    round: opts.round,
    max_rounds: opts.maxRounds,
    cap_reached: outcome.status === 'rejected' && opts.round >= opts.maxRounds,
    elapsed_ms: elapsedMs,
    thread_id: threadId,
    codex_exit_code: outcome.codexExit,
    snapshot_skipped: beforeSnap.skipped || afterSnap.skipped,
    working_tree_unchanged: unchanged,
    changed_files: changedFiles,
    review_status: outcome.status,
    verdict: outcome.verdict,
    verdict_error: outcome.verdictErr,
    archive_path: archivePath,
    error_category: errorCategory,
    error_detail: errDetail,
    had_final_answer: Boolean(finalText),
    commentary_preview: commentaryPreview,
  };
  process.stdout.write(`CODEX_REVIEW_META=${JSON.stringify(meta)}\n`);
  const bodyOut = outcome.status === 'approved' && !opts.full
    ? (archivePath ? `archive: ${archivePath}\nVERDICT: APPROVE` : 'VERDICT: APPROVE')
    : finalText;
  process.stdout.write(`=== REVIEW OUTPUT ===\n${bodyOut}\n`);
  if (outcome.exitCode === 4) {
    const listStr = changedFiles.length > 0 ? `: ${changedFiles.join(', ')}` : '';
    die(`Working tree changed during read-only Codex review${listStr}`, 4);
  }
  if (outcome.exitCode === 3) {
    if (outcome.verdictErr) process.stderr.write(`${outcome.verdictErr}\n`);
    process.exit(3);
  }
  if (outcome.exitCode !== 0) {
    if (errDetail) process.stderr.write(`${errDetail}\n`);
    process.exit(outcome.exitCode);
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
      process.stdout.write(
        'Usage: node codex-review.mjs <check|plan|ask|review|redteam> --repo <dir> [--task <id>] [--round <n>] [--max-rounds <2|5>] [--effort <level>] [--timeout <sec>] [--focus <text>] [--model <slug>] [--skip-git-repo-check] [--plan-stdin | --plan-file <path>] [--brief-stdin | --brief-file <path>] [--draft-stdin | --draft-file <path>] [--prompt <text> | --prompt-file <path> | --prompt-stdin] [--resume <id>] [--no-archive] [--full]\n',
      );
      process.exit(cmd ? 0 : 2);
    } else if (cmd === 'check') {
      if (rest.length > 0) die(`Unknown arguments for check: ${rest.join(' ')}`, 2);
      runCheck();
    } else if (REVIEW_MODES.has(cmd)) {
      runReview(cmd, rest);
    } else {
      die(`Unknown subcommand: ${cmd}`, 2);
    }
  } catch (err) {
    die(err instanceof Error ? err.message : String(err), 1);
  }
}
