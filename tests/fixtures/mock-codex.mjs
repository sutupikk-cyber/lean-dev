#!/usr/bin/env node
/**
 * Standalone mock Codex CLI executable and shared test helpers.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
export const MOCK_CODEX_PATH = __filename;
export const DEFAULT_SCRIPT_PATH = path.resolve(
  path.dirname(__filename),
  '..',
  '..',
  'skills',
  'lean-dev',
  'scripts',
  'codex-review.mjs',
);

export function resolveScriptPath() {
  return path.resolve(process.env.CODEX_REVIEW_SCRIPT || DEFAULT_SCRIPT_PATH);
}

export function initGitRepo(dir) {
  const git = (args) => {
    const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', shell: false });
    assert.equal(r.status, 0, `git ${args.join(' ')} failed: ${r.stderr}`);
  };
  git(['init', '-b', 'main']);
  git(['config', 'user.name', 'Test User']);
  git(['config', 'user.email', 'test@example.com']);
  fs.writeFileSync(path.join(dir, '.gitignore'), '_reviews/\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'PLAN.md'), '# Initial Plan\n', 'utf8');
  git(['add', '.']);
  git(['commit', '-m', 'init']);
}

export function parseMetaLines(stdout) {
  return String(stdout || '')
    .split(/\r?\n/)
    .filter((l) => l.startsWith('CODEX_REVIEW_META='))
    .map((l) => JSON.parse(l.slice('CODEX_REVIEW_META='.length)));
}

export function parseSingleMeta(stdout) {
  const metas = parseMetaLines(stdout);
  assert.equal(metas.length, 1, `Expected exactly 1 CODEX_REVIEW_META line, got ${metas.length} in:\n${stdout}`);
  return metas[0];
}

function runMockCli() {
  const args = process.argv.slice(2);
  if (args[0] === '--version') {
    console.log('codex-cli 0.174.0-mock');
    process.exit(0);
  }
  if (args[0] === 'login' && args[1] === 'status') {
    console.log('Logged in using ChatGPT');
    process.exit(0);
  }
  if (args[0] !== 'exec') {
    process.exit(2);
  }

  const mode = process.env.MOCK_CODEX_MODE || 'final_approve';
  const outIdx = args.indexOf('-o');
  const outFile = outIdx !== -1 ? args[outIdx + 1] : null;
  const promptText = fs.readFileSync(0, 'utf8');
  const isResume = args[1] === 'resume';
  const threadId = isResume ? args[2] : (process.env.MOCK_THREAD_ID || 'thread-mock-001');
  if (process.env.MOCK_RECORD_FILE) {
    fs.writeFileSync(process.env.MOCK_RECORD_FILE, JSON.stringify({ args, promptText }), 'utf8');
  }

  console.log(JSON.stringify({ type: 'thread.started', thread_id: threadId }));

  if (mode === 'quota_exhausted_replay' || mode === 'quota_exhausted_exit0') {
    console.log(JSON.stringify({ type: 'item.completed', item: { id: 'i1', type: 'agent_message', phase: 'commentary', text: 'Checking repo contracts and PLAN.md before verdict...' } }));
    console.log(JSON.stringify({ type: 'item.completed', item: { id: 'i2', type: 'command_execution', command: 'git status -s', exit_code: 0 } }));
    console.log(JSON.stringify({ type: 'turn.failed', error: { message: "You've hit your usage limit for gpt-6.2-astra." } }));
    console.log(JSON.stringify({ type: 'event_msg', payload: { type: 'task_complete', error: { codex_error_info: 'usage_limit_exceeded' } } }));
    if (outFile) fs.writeFileSync(outFile, 'Checking repo contracts and PLAN.md before verdict...', 'utf8');
    process.exit(mode === 'quota_exhausted_exit0' ? 0 : 1);
  }
  if (mode === 'final_approve_with_task_complete_error') {
    const msg = 'Looks good.\nVERDICT: APPROVE';
    if (outFile) fs.writeFileSync(outFile, msg, 'utf8');
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', phase: 'final_answer', text: msg } }));
    console.log(JSON.stringify({ type: 'event_msg', payload: { type: 'task_complete', error: { message: 'stream disconnected', codex_error_info: 'response_failed' } } }));
    process.exit(0);
  }
  if (mode === 'commentary_only_exit0') {
    const comm = 'Preliminary commentary: reading source files now.';
    console.log(JSON.stringify({ type: 'item.completed', item: { id: 'i1', type: 'agent_message', phase: 'commentary', text: comm } }));
    console.log(JSON.stringify({ type: 'item.completed', item: { id: 'i2', type: 'command_execution', command: 'node -v', exit_code: 0 } }));
    if (outFile) fs.writeFileSync(outFile, comm, 'utf8');
    process.exit(0);
  }
  if (mode === 'untagged_then_tool_exit0') {
    console.log(JSON.stringify({ type: 'item.completed', item: { id: 'i1', type: 'agent_message', text: 'Pre-tool note' } }));
    console.log(JSON.stringify({ type: 'item.completed', item: { id: 'i2', type: 'mcp_tool_call', name: 'read_file' } }));
    process.exit(0);
  }
  if (mode === 'mutate') {
    fs.writeFileSync(path.join(process.cwd(), 'mutated.tmp'), 'bad\n', 'utf8');
    const msg = 'Looks fine\nVERDICT: APPROVE';
    if (outFile) fs.writeFileSync(outFile, msg, 'utf8');
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', phase: 'final_answer', text: msg } }));
    process.exit(0);
  }
  if (mode === 'final_missing_verdict') {
    const msg = 'Reviewed the plan and found minor suggestions only.';
    if (outFile) fs.writeFileSync(outFile, msg, 'utf8');
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', phase: 'final_answer', text: msg } }));
    process.exit(0);
  }
  if (mode === 'legacy_untagged_approve') {
    const msg = 'Legacy untagged review output.\nVERDICT: APPROVE';
    if (outFile) fs.writeFileSync(outFile, msg, 'utf8');
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: msg } }));
    process.exit(0);
  }
  if (mode === 'final_reject') {
    const msg = 'Hard blocker found at src/a.js:10.\nVERDICT: REJECT';
    if (outFile) fs.writeFileSync(outFile, msg, 'utf8');
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', phase: 'commentary', text: 'Inspecting files...' } }));
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'command_execution', command: 'dir' } }));
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', phase: 'final_answer', text: msg } }));
    process.exit(0);
  }

  const msg = 'All 4 hard-blocker checks passed.\nVERDICT: APPROVE';
  if (outFile) fs.writeFileSync(outFile, msg, 'utf8');
  console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', phase: 'commentary', text: 'Checking repo...' } }));
  console.log(JSON.stringify({ type: 'item.completed', item: { type: 'command_execution', command: 'dir' } }));
  console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', phase: 'final_answer', content: [{ type: 'output_text', text: msg }] } }));
  process.exit(0);
}

function isMain() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(__filename);
  } catch {
    return path.resolve(process.argv[1]) === __filename;
  }
}

if (isMain()) {
  runMockCli();
}
