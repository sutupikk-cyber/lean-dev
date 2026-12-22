import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PLUGIN_ROOT = path.resolve(__dirname, '..');
const DEFAULT_SCRIPT_PATH = path.join(DEFAULT_PLUGIN_ROOT, 'skills', 'lean-dev', 'scripts', 'codex-review.mjs');
const SCRIPT_PATH = path.resolve(process.env.CODEX_REVIEW_SCRIPT || DEFAULT_SCRIPT_PATH);
const PLUGIN_ROOT = path.resolve(path.dirname(SCRIPT_PATH), '..', '..', '..');
const TEMPLATE_GLOBAL_AGENTS = path.join(DEFAULT_PLUGIN_ROOT, 'templates', 'dsh-global-agents.template.md');
const TEMPLATE_PROJECT_AGENTS = path.join(DEFAULT_PLUGIN_ROOT, 'templates', 'project-agents.template.md');
const mod = await import(pathToFileURL(SCRIPT_PATH).href);

const tempDirs = [];

function makeTempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function initGitRepo(dir) {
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

function writeMockCodex(dir) {
  const mockPath = path.join(dir, 'mock-codex.mjs');
  const lines = [
    "import fs from 'node:fs';",
    "import path from 'node:path';",
    'const args = process.argv.slice(2);',
    "if (args[0] === '--version') { console.log('codex-cli 0.174.0-mock'); process.exit(0); }",
    "if (args[0] === 'login' && args[1] === 'status') { console.log('Logged in using ChatGPT'); process.exit(0); }",
    "if (args[0] === 'exec') {",
    "  const mode = process.env.MOCK_CODEX_MODE || 'final_approve';",
    "  const outIdx = args.indexOf('-o');",
    '  const outFile = outIdx !== -1 ? args[outIdx + 1] : null;',
    "  const promptText = fs.readFileSync(0, 'utf8');",
    "  const isResume = args[1] === 'resume';",
    "  const threadId = isResume ? args[2] : (process.env.MOCK_THREAD_ID || 'thread-mock-001');",
    "  if (process.env.MOCK_RECORD_FILE) fs.writeFileSync(process.env.MOCK_RECORD_FILE, JSON.stringify({ args, promptText }), 'utf8');",
    "  console.log(JSON.stringify({ type: 'thread.started', thread_id: threadId }));",
    "  if (mode === 'quota_exhausted_replay' || mode === 'quota_exhausted_exit0') {",
    "    console.log(JSON.stringify({ type: 'item.completed', item: { id: 'i1', type: 'agent_message', phase: 'commentary', text: 'Checking repo contracts and PLAN.md before verdict...' } }));",
    "    console.log(JSON.stringify({ type: 'item.completed', item: { id: 'i2', type: 'command_execution', command: 'git status -s', exit_code: 0 } }));",
    "    console.log(JSON.stringify({ type: 'turn.failed', error: { message: \"You've hit your usage limit for gpt-6.2-astra.\" } }));",
    "    console.log(JSON.stringify({ type: 'event_msg', payload: { type: 'task_complete', error: { codex_error_info: 'usage_limit_exceeded' } } }));",
    "    if (outFile) fs.writeFileSync(outFile, 'Checking repo contracts and PLAN.md before verdict...', 'utf8');",
    "    process.exit(mode === 'quota_exhausted_exit0' ? 0 : 1);",
    '  }',
    "  if (mode === 'final_approve_with_task_complete_error') {",
    "    const msg = 'Looks good.\\nVERDICT: APPROVE';",
    '    if (outFile) fs.writeFileSync(outFile, msg, "utf8");',
    "    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', phase: 'final_answer', text: msg } }));",
    "    console.log(JSON.stringify({ type: 'event_msg', payload: { type: 'task_complete', error: { message: 'stream disconnected', codex_error_info: 'response_failed' } } }));",
    '    process.exit(0);',
    '  }',
    "  if (mode === 'commentary_only_exit0') {",
    "    const comm = 'Preliminary commentary: reading source files now.';",
    "    console.log(JSON.stringify({ type: 'item.completed', item: { id: 'i1', type: 'agent_message', phase: 'commentary', text: comm } }));",
    "    console.log(JSON.stringify({ type: 'item.completed', item: { id: 'i2', type: 'command_execution', command: 'node -v', exit_code: 0 } }));",
    "    if (outFile) fs.writeFileSync(outFile, comm, 'utf8');",
    '    process.exit(0);',
    '  }',
    "  if (mode === 'untagged_then_tool_exit0') {",
    "    console.log(JSON.stringify({ type: 'item.completed', item: { id: 'i1', type: 'agent_message', text: 'Pre-tool note' } }));",
    "    console.log(JSON.stringify({ type: 'item.completed', item: { id: 'i2', type: 'mcp_tool_call', name: 'read_file' } }));",
    '    process.exit(0);',
    '  }',
    "  if (mode === 'mutate') {",
    "    fs.writeFileSync(path.join(process.cwd(), 'mutated.tmp'), 'bad\\n', 'utf8');",
    "    const msg = 'Looks fine\\nVERDICT: APPROVE';",
    '    if (outFile) fs.writeFileSync(outFile, msg, "utf8");',
    "    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', phase: 'final_answer', text: msg } }));",
    '    process.exit(0);',
    '  }',
    "  if (mode === 'final_missing_verdict') {",
    "    const msg = 'Reviewed the plan and found minor suggestions only.';",
    '    if (outFile) fs.writeFileSync(outFile, msg, "utf8");',
    "    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', phase: 'final_answer', text: msg } }));",
    '    process.exit(0);',
    '  }',
    "  if (mode === 'legacy_untagged_approve') {",
    "    const msg = 'Legacy untagged review output.\\nVERDICT: APPROVE';",
    '    if (outFile) fs.writeFileSync(outFile, msg, "utf8");',
    "    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: msg } }));",
    '    process.exit(0);',
    '  }',
    "  if (mode === 'final_reject') {",
    "    const msg = 'Hard blocker found at src/a.js:10.\\nVERDICT: REJECT';",
    '    if (outFile) fs.writeFileSync(outFile, msg, "utf8");',
    "    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', phase: 'commentary', text: 'Inspecting files...' } }));",
    "    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'command_execution', command: 'dir' } }));",
    "    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', phase: 'final_answer', text: msg } }));",
    '    process.exit(0);',
    '  }',
    "  const msg = 'All 4 hard-blocker checks passed.\\nVERDICT: APPROVE';",
    '  if (outFile) fs.writeFileSync(outFile, msg, "utf8");',
    "  console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', phase: 'commentary', text: 'Checking repo...' } }));",
    "  console.log(JSON.stringify({ type: 'item.completed', item: { type: 'command_execution', command: 'dir' } }));",
    "  console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', phase: 'final_answer', content: [{ type: 'output_text', text: msg }] } }));",
    '  process.exit(0);',
    '}',
    'process.exit(2);',
  ];
  fs.writeFileSync(mockPath, lines.join('\n'), 'utf8');
  return mockPath;
}

function parseMetaLines(stdout) {
  return String(stdout || '')
    .split(/\r?\n/)
    .filter((l) => l.startsWith('CODEX_REVIEW_META='))
    .map((l) => JSON.parse(l.slice('CODEX_REVIEW_META='.length)));
}

function parseSingleMeta(stdout) {
  const metas = parseMetaLines(stdout);
  assert.equal(metas.length, 1, `Expected exactly 1 CODEX_REVIEW_META line, got ${metas.length} in:\n${stdout}`);
  return metas[0];
}

after(() => {
  for (const dir of tempDirs) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});

describe('lean-dev v3.9.2 codex-review, plugin & template contract', () => {
  it('1. renderPrompt re-review output removes < 15 / score formulas and keeps Scope Lock', () => {
    const out = mod.renderPrompt(
      { task: 'plan', round: 2, maxRounds: 2, resume: 'thr-123', planText: '# Plan' },
      'Base rubric',
    );
    assert.equal(/<\s*15\b/.test(out), false);
    assert.equal(/频率\s*[×x*]\s*严重度/.test(out), false);
    assert.match(out, /\[Re-Review Context — Round 2\/2 Scope Lock\]/);
    assert.match(out, /FINAL ROUND:/);
    assert.match(out, /4 blocking criteria/);
  });

  it('2. parseCodexJsonl & selectFinalText handle phase, array content, tool items, turn.failed, and task_complete', () => {
    const sample = [
      JSON.stringify({ type: 'thread.started', thread_id: 'thr-x1' }),
      JSON.stringify({ type: 'event_msg', payload: { type: 'item_completed', item: { type: 'agent_message', phase: 'commentary', text: 'Opening commentary' } } }),
      JSON.stringify({ type: 'item.completed', item: { type: 'CommandExecution', command: 'ls' } }),
      JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', phase: 'final_answer', content: [{ type: 'output_text', text: 'Final body\nVERDICT: APPROVE' }] } }),
      JSON.stringify({ type: 'turn.failed', error: { message: "You've hit your usage limit" } }),
      JSON.stringify({ type: 'task_complete', error: { codex_error_info: 'usage_limit_exceeded' } }),
    ].join('\n');

    const p = mod.parseCodexJsonl(sample);
    assert.equal(p.threadId, 'thr-x1');
    assert.equal(p.lastCommentary, 'Opening commentary');
    assert.equal(p.lastFinalAnswer, 'Final body\nVERDICT: APPROVE');
    assert.equal(p.sawToolAfterLastAgentMessage, false);
    assert.equal(p.turnFailed, true);
    assert.equal(p.taskCompleteFailed, true);
    assert.equal(p.errors.length, 2);

    const commentaryOnly = mod.parseCodexJsonl([
      JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', phase: 'commentary', text: 'Just thinking' } }),
      JSON.stringify({ type: 'item.completed', item: { type: 'web_search', query: 'foo' } }),
    ].join('\n'));
    assert.equal(commentaryOnly.sawToolAfterLastAgentMessage, true);
    assert.equal(commentaryOnly.lastAgentMessage, '');
    assert.equal(mod.selectFinalText(commentaryOnly, 'Just thinking'), '');

    const catQuota = mod.classifyCodexError("You've hit your usage limit | usage_limit_exceeded", 'engine_error', 1);
    assert.equal(catQuota.error_category, 'quota_exhausted');
    assert.equal(mod.classifyCodexError('no final answer', 'missing_final_answer', 0).error_category, 'missing_final_answer');
    assert.equal(mod.classifyCodexError('not git', 'startup_error', undefined).error_category, 'startup_error');
  });

  it('3. non-Git repo and startup errors emit exactly 1 startup_error CODEX_REVIEW_META and non-zero exit (CI-offline with mock)', () => {
    const mockDir = makeTempDir('ld39-mockst3-');
    const mock = writeMockCodex(mockDir);
    const nonGitDir = makeTempDir('ld39-nongit-');
    const gitWhere = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', ['git'], { encoding: 'utf8', shell: false });
    const gitOnlyPath = gitWhere.status === 0
      ? path.dirname(gitWhere.stdout.trim().split(/\r?\n/)[0].trim())
      : (process.env.PATH || '');
    const res = spawnSync(process.execPath, [SCRIPT_PATH, 'plan', '--repo', nonGitDir, '--plan-stdin'], {
      input: '# Plan\n',
      env: { ...process.env, CODEX_CLI_EXE: mock, PATH: gitOnlyPath },
      encoding: 'utf8',
    });
    assert.equal(res.status, 2);
    assert.match(res.stderr, /Not inside a Git repository/);
    const meta = parseSingleMeta(res.stdout);
    assert.equal(meta.review_status, 'startup_error');
    assert.equal(meta.error_category, 'startup_error');
    assert.equal(meta.had_final_answer, false);
    assert.equal(meta.commentary_preview, null);
    assert.equal(meta.verdict, null);
    assert.equal(meta.archive_path, null);
    assert.equal(meta.codex_exit_code, null);
    assert.equal(meta.plan_source, 'stdin');

    const repo = makeTempDir('ld39-emptyin-');
    initGitRepo(repo);
    const resEmpty = spawnSync(process.execPath, [SCRIPT_PATH, 'plan', '--repo', repo, '--plan-stdin'], {
      input: '   \n ',
      env: { ...process.env, CODEX_CLI_EXE: mock },
      encoding: 'utf8',
    });
    assert.equal(resEmpty.status, 2);
    const metaEmpty = parseSingleMeta(resEmpty.stdout);
    assert.equal(metaEmpty.review_status, 'startup_error');
    assert.equal(metaEmpty.error_category, 'startup_error');
    assert.match(resEmpty.stderr, /Plan text is empty/);

    const resCap = spawnSync(process.execPath, [SCRIPT_PATH, 'plan', '--repo', repo, '--round', '3'], {
      env: { ...process.env, CODEX_CLI_EXE: mock },
      encoding: 'utf8',
    });
    assert.equal(resCap.status, 2);
    const metaCap = parseSingleMeta(resCap.stdout);
    assert.equal(metaCap.review_status, 'startup_error');
    assert.equal(metaCap.round, 3);
    assert.equal(metaCap.max_rounds, 2);

    const resBadMax = spawnSync(process.execPath, [SCRIPT_PATH, 'plan', '--repo', repo, '--round', '6', '--max-rounds', '6'], {
      env: { ...process.env, CODEX_CLI_EXE: mock },
      encoding: 'utf8',
    });
    assert.equal(resBadMax.status, 2);
    assert.match(resBadMax.stderr, /Allowed values: 2 \(default\) or 5/);
    const metaBadMax = parseSingleMeta(resBadMax.stdout);
    assert.equal(metaBadMax.review_status, 'startup_error');
  });

  it('4. quota exhaustion replay returns engine_error + quota_exhausted + had_final_answer=false + archive_path=null', () => {
    const repo = makeTempDir('ld39-quota-');
    initGitRepo(repo);
    const mockDir = makeTempDir('ld39-mockq-');
    const mock = writeMockCodex(mockDir);

    for (const mode of ['quota_exhausted_replay', 'quota_exhausted_exit0']) {
      const res = spawnSync(process.execPath, [SCRIPT_PATH, 'plan', '--repo', repo, '--plan-stdin'], {
        input: '# Plan\n- Check quota replay\n',
        env: { ...process.env, CODEX_CLI_EXE: mock, MOCK_CODEX_MODE: mode },
        encoding: 'utf8',
      });
      assert.notEqual(res.status, 0);
      const meta = parseSingleMeta(res.stdout);
      assert.equal(meta.review_status, 'engine_error');
      assert.equal(meta.error_category, 'quota_exhausted');
      assert.equal(meta.had_final_answer, false);
      assert.equal(meta.archive_path, null);
      assert.match(meta.commentary_preview || '', /Checking repo contracts/);
    }

    const tcErr = spawnSync(process.execPath, [SCRIPT_PATH, 'plan', '--repo', repo, '--plan-stdin'], {
      input: '# Plan\n- Check task_complete error with final_answer\n',
      env: { ...process.env, CODEX_CLI_EXE: mock, MOCK_CODEX_MODE: 'final_approve_with_task_complete_error' },
      encoding: 'utf8',
    });
    assert.notEqual(tcErr.status, 0);
    const tcMeta = parseSingleMeta(tcErr.stdout);
    assert.equal(tcMeta.review_status, 'engine_error');
    assert.equal(tcMeta.verdict, null);
    assert.equal(tcMeta.archive_path, null);
  });

  it('5. commentary + tool + exit 0 without final_answer exits 5 (missing_final_answer) and does not archive outFile commentary', () => {
    const repo = makeTempDir('ld39-nofinal-');
    initGitRepo(repo);
    const mockDir = makeTempDir('ld39-mocknf-');
    const mock = writeMockCodex(mockDir);

    for (const mode of ['commentary_only_exit0', 'untagged_then_tool_exit0']) {
      const res = spawnSync(process.execPath, [SCRIPT_PATH, 'plan', '--repo', repo, '--plan-stdin'], {
        input: '# Plan\n- Missing final answer\n',
        env: { ...process.env, CODEX_CLI_EXE: mock, MOCK_CODEX_MODE: mode },
        encoding: 'utf8',
      });
      assert.equal(res.status, 5, res.stderr);
      const meta = parseSingleMeta(res.stdout);
      assert.equal(meta.review_status, 'missing_final_answer');
      assert.equal(meta.error_category, 'missing_final_answer');
      assert.equal(meta.had_final_answer, false);
      assert.equal(meta.archive_path, null);
      assert.equal(fs.existsSync(path.join(repo, '_reviews')), false);
    }
  });

  it('6. invalid_verdict exits 3, guard_failed exits 4, and normal final_answer / legacy outFile exit 0', () => {
    const repo = makeTempDir('ld39-states-');
    initGitRepo(repo);
    const mockDir = makeTempDir('ld39-mockst-');
    const mock = writeMockCodex(mockDir);

    const badV = spawnSync(process.execPath, [SCRIPT_PATH, 'plan', '--repo', repo, '--plan-stdin'], {
      input: '# Plan',
      env: { ...process.env, CODEX_CLI_EXE: mock, MOCK_CODEX_MODE: 'final_missing_verdict' },
      encoding: 'utf8',
    });
    assert.equal(badV.status, 3);
    const badMeta = parseSingleMeta(badV.stdout);
    assert.equal(badMeta.review_status, 'invalid_verdict');
    assert.equal(badMeta.error_category, 'invalid_verdict');
    assert.equal(badMeta.had_final_answer, true);

    const okFinal = spawnSync(process.execPath, [SCRIPT_PATH, 'plan', '--repo', repo, '--plan-stdin'], {
      input: '# Plan',
      env: { ...process.env, CODEX_CLI_EXE: mock, MOCK_CODEX_MODE: 'final_approve' },
      encoding: 'utf8',
    });
    assert.equal(okFinal.status, 0, okFinal.stderr);
    const okMeta = parseSingleMeta(okFinal.stdout);
    assert.equal(okMeta.review_status, 'approved');
    assert.equal(okMeta.verdict, 'APPROVE');
    assert.equal(okMeta.had_final_answer, true);
    assert.ok(okMeta.archive_path);

    const okReject = spawnSync(process.execPath, [SCRIPT_PATH, 'plan', '--repo', repo, '--plan-stdin'], {
      input: '# Plan',
      env: { ...process.env, CODEX_CLI_EXE: mock, MOCK_CODEX_MODE: 'final_reject' },
      encoding: 'utf8',
    });
    assert.equal(okReject.status, 0, okReject.stderr);
    const rejMeta = parseSingleMeta(okReject.stdout);
    assert.equal(rejMeta.review_status, 'rejected');
    assert.equal(rejMeta.verdict, 'REJECT');
    assert.equal(rejMeta.had_final_answer, true);

    const okLegacy = spawnSync(process.execPath, [SCRIPT_PATH, 'plan', '--repo', repo, '--plan-stdin'], {
      input: '# Plan',
      env: { ...process.env, CODEX_CLI_EXE: mock, MOCK_CODEX_MODE: 'legacy_untagged_approve' },
      encoding: 'utf8',
    });
    assert.equal(okLegacy.status, 0, okLegacy.stderr);
    const legMeta = parseSingleMeta(okLegacy.stdout);
    assert.equal(legMeta.review_status, 'approved');
    assert.equal(legMeta.had_final_answer, true);

    const mut = spawnSync(process.execPath, [SCRIPT_PATH, 'plan', '--repo', repo, '--plan-stdin'], {
      input: '# Plan',
      env: { ...process.env, CODEX_CLI_EXE: mock, MOCK_CODEX_MODE: 'mutate' },
      encoding: 'utf8',
    });
    assert.equal(mut.status, 4);
    const mutMeta = parseSingleMeta(mut.stdout);
    assert.equal(mutMeta.review_status, 'guard_failed');
    assert.equal(mutMeta.working_tree_unchanged, false);
    assert.ok(mutMeta.changed_files.includes('file:mutated.tmp'));
  });

  it('7. check subcommand and platform UTF-8 stdin pipe work with mock codex', () => {
    const repo = makeTempDir('ld39-piperepo-');
    initGitRepo(repo);
    const scratch = makeTempDir('ld39-pipemock-');
    const mock = writeMockCodex(scratch);
    const recordFile = path.join(scratch, 'pipe-rec.json');

    const chk = spawnSync(process.execPath, [SCRIPT_PATH, 'check'], {
      env: { ...process.env, CODEX_CLI_EXE: mock },
      encoding: 'utf8',
    });
    assert.equal(chk.status, 0, chk.stderr);
    const chkJson = JSON.parse(chk.stdout.trim());
    assert.equal(chkJson.ok, true);
    assert.ok('gpt-6.3-astra' in chkJson.models);

    const sampleText = '中文方案实测：双轨极简交棒 + 不可破坏清单 + 无打分外审';
    if (process.platform === 'win32') {
      const ps1 = path.join(scratch, 'pipe.ps1');
      const bom = Buffer.from([0xEF, 0xBB, 0xBF]);
      const body = [
        '$OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
        `$env:CODEX_CLI_EXE = '${mock}'`,
        "$env:MOCK_CODEX_MODE = 'final_approve'",
        `$env:MOCK_RECORD_FILE = '${recordFile}'`,
        `$codexReview = '${SCRIPT_PATH}'`,
        "@'",
        sampleText,
        `'@ | node $codexReview plan --repo '${repo}' --task ps51 --round 1 --plan-stdin`,
      ].join('\r\n');
      fs.writeFileSync(ps1, Buffer.concat([bom, Buffer.from(body, 'utf8')]));
      const psRes = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps1], { encoding: 'utf8' });
      assert.equal(psRes.status, 0, psRes.stderr);
      const meta = parseSingleMeta(psRes.stdout);
      assert.equal(meta.plan_source, 'stdin');
    } else {
      const res = spawnSync(process.execPath, [SCRIPT_PATH, 'plan', '--repo', repo, '--task', 'posix', '--round', '1', '--plan-stdin'], {
        input: `${sampleText}\n`,
        env: { ...process.env, CODEX_CLI_EXE: mock, MOCK_CODEX_MODE: 'final_approve', MOCK_RECORD_FILE: recordFile },
        encoding: 'utf8',
      });
      assert.equal(res.status, 0, res.stderr);
      const meta = parseSingleMeta(res.stdout);
      assert.equal(meta.plan_source, 'stdin');
    }

    const rec = JSON.parse(fs.readFileSync(recordFile, 'utf8'));
    assert.match(rec.promptText, /中文方案实测：双轨极简交棒 \+ 不可破坏清单 \+ 无打分外审/);
  });

  it('8. plugin v3.9.2 static consistency, CHANGELOG, project-first locator, SKILL.md bounds & Invariants checks', () => {
    const relFiles = [
      'plugin.json',
      'README.md',
      'rules/AGENTS.md',
      'skills/lean-dev/SKILL.md',
      'skills/lean-dev/references/dsh-runtime-spec.md',
      'skills/lean-dev/references/prompts.md',
      'skills/lean-dev/references/stage1-review-and-handoff.md',
      'skills/lean-dev/references/stage2-verification.md',
      'skills/lean-dev/scripts/codex-review.mjs',
    ];
    for (const rel of relFiles) {
      const full = path.join(PLUGIN_ROOT, rel);
      assert.equal(fs.existsSync(full), true, `Missing plugin file: ${full}`);
      const buf = fs.readFileSync(full);
      assert.equal(buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF, false, `Unexpected UTF-8 BOM in ${rel}`);
      assert.equal(buf.includes(Buffer.from('\r\n')), false, `Unexpected CRLF in ${rel}`);
      const text = buf.toString('utf8');
      assert.equal(/频率\s*[×x*]\s*严重度/.test(text), false, `Found old score formula in ${rel}`);
      assert.equal(/(?<![<>])<\s*15\b/.test(text), false, `Found < 15 rule in ${rel}`);
      assert.equal(/(?<![<>])>=\s*15\b/.test(text), false, `Found >= 15 rule in ${rel}`);
      assert.equal(/MODEL_PLACEHOLDER_M\d+/.test(text), false, `Found internal model placeholder in ${rel}`);
    }

    const changelogPath = path.join(PLUGIN_ROOT, 'CHANGELOG.md');
    assert.equal(fs.existsSync(changelogPath), true, 'Missing CHANGELOG.md');
    const changelogBuf = fs.readFileSync(changelogPath);
    assert.equal(changelogBuf[0] === 0xEF && changelogBuf[1] === 0xBB && changelogBuf[2] === 0xBF, false, 'Unexpected UTF-8 BOM in CHANGELOG.md');
    assert.equal(changelogBuf.includes(Buffer.from('\r\n')), false, 'Unexpected CRLF in CHANGELOG.md');
    const changelog = changelogBuf.toString('utf8');
    assert.equal(/MODEL_PLACEHOLDER_M\d+/.test(changelog), false, 'Found internal model placeholder in CHANGELOG.md');
    for (const ver of ['v3.7.0', 'v3.8.0', 'v3.9.0', 'v3.9.1', 'v3.9.2']) {
      assert.equal(changelog.includes(ver), true, `CHANGELOG.md missing ${ver}`);
    }

    const pJsonRaw = fs.readFileSync(path.join(PLUGIN_ROOT, 'plugin.json'), 'utf8');
    const pJson = JSON.parse(pJsonRaw);
    assert.equal(pJson.version, '3.9.2');
    assert.equal(pJson.license, 'MIT');
    assert.ok(pJson.author && pJson.author.name, 'plugin.json missing author');
    assert.match(pJson.description, /v3\.9/);

    const skillDir = path.join(PLUGIN_ROOT, 'skills/lean-dev');
    const refsDir = path.join(skillDir, 'references');
    const skillPath = path.join(skillDir, 'SKILL.md');
    const skillBuf = fs.readFileSync(skillPath);
    const skill = skillBuf.toString('utf8');
    const readme = fs.readFileSync(path.join(PLUGIN_ROOT, 'README.md'), 'utf8');
    const agents = fs.readFileSync(path.join(PLUGIN_ROOT, 'rules/AGENTS.md'), 'utf8');
    const dshSpecRef = fs.readFileSync(path.join(refsDir, 'dsh-runtime-spec.md'), 'utf8');
    const prompts = fs.readFileSync(path.join(refsDir, 'prompts.md'), 'utf8');
    const stage1Ref = fs.readFileSync(path.join(refsDir, 'stage1-review-and-handoff.md'), 'utf8');
    const stage2Ref = fs.readFileSync(path.join(refsDir, 'stage2-verification.md'), 'utf8');

    // SKILL.md slimming bounds
    const skillLines = skill.trimEnd().split('\n').length;
    assert.ok(skillLines >= 65 && skillLines <= 85, `Expected SKILL.md line count in 65..85, got ${skillLines}`);
    assert.ok(skillBuf.length <= 10000, `Expected SKILL.md <= 10000 bytes, got ${skillBuf.length}`);

    // Reference links resolve
    for (const match of skill.matchAll(/\[[^\]]+\]\((references\/[^)]+)\)/g)) {
      assert.equal(fs.existsSync(path.join(skillDir, match[1])), true, `Broken link in SKILL.md: ${match[1]}`);
    }
    for (const match of stage2Ref.matchAll(/\[[^\]]+\]\(([^)#:]+\.md)\)/g)) {
      assert.equal(fs.existsSync(path.join(refsDir, match[1])), true, `Broken link in stage2-verification.md: ${match[1]}`);
    }

    // PowerShell code block checks
    for (const doc of [skill, readme, stage1Ref, stage2Ref, dshSpecRef]) {
      for (const block of doc.match(/```powershell[\s\S]*?```/g) || []) {
        assert.equal(/&&|\|\|/.test(block), false, `Found && or || in PowerShell block:\n${block}`);
        for (const line of block.split(/\r?\n/)) {
          if (line.includes('--model gemini-pro-orchestrator-neon')) {
            assert.equal(/--effort\b/.test(line), false, `Orchestrator (Neon) must not pass --effort: ${line}`);
          }
          if (line.includes('--model gemini-helium')) {
            assert.equal(line.includes('--effort high'), true, `--model gemini-helium must include --effort high: ${line}`);
          }
        }
      }
    }

    // Project-first global-fallback locator contract in stage1-review-and-handoff.md and README.md
    for (const [label, doc] of [
      ['stage1-review-and-handoff.md', stage1Ref],
      ['README.md', readme],
    ]) {
      const projIdx = doc.indexOf('.agents\\plugins\\lean-dev\\skills\\lean-dev\\scripts\\codex-review.mjs');
      const globIdx = doc.indexOf('.gemini\\config\\plugins\\lean-dev\\skills\\lean-dev\\scripts\\codex-review.mjs');
      assert.ok(projIdx !== -1 && globIdx !== -1 && projIdx < globIdx, `${label} must locate project-level codex-review.mjs before global fallback`);
      assert.match(doc, /CODEX_PLAN_MODEL/);
      assert.match(doc, /CODEX_CLI_EXE/);
    }
    assert.match(stage1Ref, /\.\/\.agents\/plugins\/lean-dev\/skills\/lean-dev\/scripts\/codex-review\.mjs/);

    // Dual-track handoff, Invariants, DSH spec, cross-scope deletion, and runtime guard keywords
    assert.match(skill, /<= 15.*极简交棒指针/);
    assert.match(readme, /## 五角色闭环分层配模/);
    assert.match(readme, /TASKS\.md#phase-2/);
    assert.match(readme, /严禁引用仓库残留旧 PLAN\.md/);
    assert.match(readme, /审 · 换 · 验 · 分/);
    assert.match(readme, /仅在 Windows/);
    assert.match(readme, /macOS \/ Linux/);
    assert.ok(Buffer.byteLength(agents, 'utf8') <= 3500, 'rules/AGENTS.md must stay <= 3500 bytes');
    assert.match(prompts, /<!-- PROMPT:plan:START -->/);
    assert.match(prompts, /<!-- PROMPT:plan:END -->/);
    assert.match(prompts, /不可破坏清单（Invariants）/);
    assert.match(readme, /不可破坏清单（Invariants）/);
    assert.match(dshSpecRef, /非 DSH 日常运行的普通开发仓/);
    assert.match(stage2Ref, /通用工作区洁净门禁/);

    // Zero legacy Hydrogen references across all plugin files and CHANGELOG
    for (const [label, doc] of [
      ['plugin.json', pJsonRaw],
      ['README.md', readme],
      ['CHANGELOG.md', changelog],
      ['rules/AGENTS.md', agents],
      ['SKILL.md', skill],
      ['stage1-review-and-handoff.md', stage1Ref],
    ]) {
      assert.equal(doc.includes('Helium'), true, `${label} must reference Helium`);
      assert.equal(/Hydrogen/i.test(doc), false, `${label} must not contain legacy Hydrogen references`);
    }

    function assertDualTemplates(doc, label, tagA, tagB) {
      const lines = doc.split(/\r?\n/);
      const idxA = lines.findIndex((l) => l.startsWith(tagA));
      const idxB = lines.findIndex((l) => l.startsWith(tagB));
      assert.ok(idxA !== -1 && idxB !== -1 && idxA < idxB, `${label} must place ${tagA} before ${tagB}`);
      assert.ok(lines[idxA + 1].includes('--model gemini-pro-orchestrator-neon'));
      assert.equal(/--effort\b/.test(lines[idxA + 1]), false);
      assert.ok(lines[idxB + 1].includes('--model gemini-helium --effort high'));
    }
    assertDualTemplates(stage1Ref, 'stage1-review-and-handoff.md', '# 3a.', '# 3b.');
    assertDualTemplates(readme, 'README.md', '# 4a.', '# 4b.');
  });

  it('9. templates/dsh-global-agents.template.md and templates/project-agents.template.md satisfy UTF-16 <= 800, LF/no-BOM, keywords & safe filenames', () => {
    const templatesDir = path.join(DEFAULT_PLUGIN_ROOT, 'templates');
    const entries = fs.readdirSync(templatesDir);
    assert.equal(entries.includes('AGENTS.md'), false, 'templates/ must never contain literal AGENTS.md');
    assert.equal(entries.includes('SKILL.md'), false, 'templates/ must never contain literal SKILL.md');

    for (const filePath of [TEMPLATE_GLOBAL_AGENTS, TEMPLATE_PROJECT_AGENTS]) {
      assert.equal(fs.existsSync(filePath), true, `Missing template: ${filePath}`);
      const buf = fs.readFileSync(filePath);
      assert.equal(buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF, false, `Unexpected BOM in ${filePath}`);
      assert.equal(buf.includes(Buffer.from('\r\n')), false, `Unexpected CRLF in ${filePath}`);
      assert.ok(buf.toString('utf8').length <= 800, `Template exceeds UTF-16 800 chars: ${filePath}`);
    }

    const globalText = fs.readFileSync(TEMPLATE_GLOBAL_AGENTS, 'utf8');
    for (const kw of [
      '只读', '原始错', 'PRD.md', 'BUGS.md', 'PS 5.1', '先说人话',
      '实测／推断／未知', '跨单位与分项写换算并闭合', '转交开发单', '脱敏',
      '未写入', '只读问询禁写盘', '真源', '正文', '护栏拦截', '路径判据',
      '跨范围删目录', '询问或定方案前', '最近修改时间', '未提交', '未推送',
      'Orca', '周边引用', '置顶披露', '单独二次确认', '打包混问',
      '冷归档', '系统回收站', '专项确认', '永久销毁',
    ]) {
      assert.equal(globalText.includes(kw), true, `Missing required keyword in global template: ${kw}`);
    }

    const projText = fs.readFileSync(TEMPLATE_PROJECT_AGENTS, 'utf8');
    for (const kw of ['唯一运行入口', '绕过', 'BUGS.md', 'Skill 索引', '未写入']) {
      assert.equal(projText.includes(kw), true, `Missing required keyword in project template: ${kw}`);
    }
  });

  it('10. cross-platform resolveCodexExe, findCodexInPath, buildWinCmdLine, getCodexIsolationFlags & symlink entrypoint', () => {
    // Platform-aware isolation flags (Windows defaults to unelevated read-only + approval_policy="never")
    const winFlags = mod.getCodexIsolationFlags('win32', {});
    const winElevFlags = mod.getCodexIsolationFlags('win32', { CODEX_WINDOWS_SANDBOX: 'elevated' });
    const macFlags = mod.getCodexIsolationFlags('darwin', {});
    const linFlags = mod.getCodexIsolationFlags('linux', {});
    assert.equal(winFlags.includes('windows.sandbox="unelevated"'), true);
    assert.equal(winFlags.includes('approval_policy="never"'), true);
    assert.equal(winElevFlags.includes('windows.sandbox="elevated"'), true);
    assert.throws(() => mod.getCodexIsolationFlags('win32', { CODEX_WINDOWS_SANDBOX: 'bogus' }), (err) => err.exitCode === 2);
    assert.equal(macFlags.some((f) => f.includes('windows.sandbox')), false);
    assert.equal(linFlags.some((f) => f.includes('windows.sandbox')), false);
    assert.equal(mod.buildCodexArgs({ repo: '/r', model: 'm', effort: 'high' }, '/out.md', 'linux', {}).some((f) => f.includes('windows.sandbox')), false);

    // Invalid CODEX_CLI_EXE fails with exit 2 and does not silently fall back
    const missingExe = path.join(makeTempDir('ld39-miss-'), 'nope-codex.exe');
    assert.throws(() => mod.resolveCodexExe({ env: { CODEX_CLI_EXE: missingExe }, platform: 'linux' }), (err) => err.exitCode === 2);

    // Default resolution does NOT trust shared os.tmpdir()/codex-cli-exe.cache
    const fakeSharedCache = path.join(os.tmpdir(), 'codex-cli-exe.cache');
    const decoyDir = makeTempDir('ld39-decoy-');
    const decoyExe = path.join(decoyDir, 'decoy-codex.exe');
    fs.writeFileSync(decoyExe, 'decoy', 'utf8');
    let wroteSharedCache = false;
    const hadSharedCache = fs.existsSync(fakeSharedCache);
    if (!hadSharedCache) {
      fs.writeFileSync(fakeSharedCache, `${decoyExe}\n`, 'utf8');
      wroteSharedCache = true;
    }
    try {
      assert.throws(() => mod.resolveCodexExe({ env: { PATH: '' }, platform: 'linux' }), (err) => err.exitCode === 2);
      const explicitCache = path.join(decoyDir, 'explicit.cache');
      fs.writeFileSync(explicitCache, `${decoyExe}\n`, 'utf8');
      assert.equal(mod.resolveCodexExe({ env: { PATH: '', CODEX_EXE_CACHE_FILE: explicitCache }, platform: 'linux' }), decoyExe);
    } finally {
      if (wroteSharedCache && fs.existsSync(fakeSharedCache)) fs.unlinkSync(fakeSharedCache);
    }

    // findCodexInPath Windows priority: .exe > .cmd > .bat > .com, ignoring bare bash shim & .sandbox-bin
    const binDir = makeTempDir('ld39-winbin-');
    const sandboxDir = path.join(binDir, '.sandbox-bin');
    fs.mkdirSync(sandboxDir, { recursive: true });
    fs.writeFileSync(path.join(sandboxDir, 'codex.exe'), 'bad', 'utf8');
    fs.writeFileSync(path.join(binDir, 'codex'), '#!/bin/sh\necho shim\n', 'utf8');
    fs.writeFileSync(path.join(binDir, 'codex.cmd'), '@echo off\n', 'utf8');
    assert.equal(
      mod.findCodexInPath({ env: { PATH: `${sandboxDir};${binDir}` }, platform: 'win32' }),
      path.join(binDir, 'codex.cmd'),
    );
    fs.writeFileSync(path.join(binDir, 'codex.exe'), 'exe', 'utf8');
    assert.equal(
      mod.findCodexInPath({ env: { PATH: `${sandboxDir};${binDir}` }, platform: 'win32' }),
      path.join(binDir, 'codex.exe'),
    );

    // buildWinCmdLine rejects control chars
    assert.throws(() => mod.buildWinCmdLine('C:\\dir\\codex.cmd', ['ok\nInjected']), (err) => err.exitCode === 2);
    assert.throws(() => mod.buildWinCmdLine('C:\\dir\\codex.cmd', ['ok\rbad']), (err) => err.exitCode === 2);
    assert.throws(() => mod.buildWinCmdLine('C:\\dir\\codex.cmd', ['ok\0bad']), (err) => err.exitCode === 2);

    // Windows .cmd shim execution preserves spaces in path and -c key="value" arguments
    if (process.platform === 'win32') {
      const cmdDir = makeTempDir('ld39 cmd space ');
      const recorder = path.join(cmdDir, 'args-recorder.mjs');
      const recordOut = path.join(cmdDir, 'recorded.json');
      fs.writeFileSync(
        recorder,
        [
          "import fs from 'node:fs';",
          "const args = process.argv.slice(2);",
          "if (args[0] === '--version') { console.log('codex-cmd 1.0'); process.exit(0); }",
          "if (args[0] === 'login' && args[1] === 'status') { console.log('Logged in'); process.exit(0); }",
          `fs.writeFileSync(${JSON.stringify(recordOut)}, JSON.stringify(args), 'utf8');`,
          "const oi = args.indexOf('-o'); if (oi !== -1) fs.writeFileSync(args[oi+1], 'OK\\nVERDICT: APPROVE', 'utf8');",
          "console.log(JSON.stringify({ type: 'thread.started', thread_id: 'thr-cmd' }));",
          "console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', phase: 'final_answer', text: 'OK\\nVERDICT: APPROVE' } }));",
        ].join('\n'),
        'utf8',
      );
      const shimPath = path.join(cmdDir, 'codex.cmd');
      fs.writeFileSync(shimPath, `@echo off\r\n"${process.execPath}" "${recorder}" %*\r\n`, 'utf8');

      const repo = makeTempDir('ld39-cmdrepo-');
      initGitRepo(repo);
      const res = spawnSync(process.execPath, [SCRIPT_PATH, 'plan', '--repo', repo, '--plan-stdin'], {
        input: '# Plan via cmd shim\n',
        env: { ...process.env, CODEX_CLI_EXE: shimPath },
        encoding: 'utf8',
      });
      assert.equal(res.status, 0, res.stderr);
      const recordedArgs = JSON.parse(fs.readFileSync(recordOut, 'utf8'));
      assert.equal(recordedArgs.includes('windows.sandbox="unelevated"'), true, `Lost quotes in cmd shim args: ${JSON.stringify(recordedArgs)}`);
      assert.equal(recordedArgs.includes('approval_policy="never"'), true, `Lost approval_policy arg in cmd shim args: ${JSON.stringify(recordedArgs)}`);
      assert.equal(recordedArgs.includes('web_search="disabled"'), true, `Lost web_search arg in cmd shim args: ${JSON.stringify(recordedArgs)}`);
    } else {
      const posixBin = makeTempDir('ld39-posixbin-');
      const exePath = path.join(posixBin, 'codex');
      fs.writeFileSync(exePath, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
      assert.equal(mod.findCodexInPath({ env: { PATH: posixBin }, platform: process.platform }), exePath);
    }

    // Symlink-safe main-module detection (skip cleanly if OS forbids unprivileged symlink)
    const linkDir = makeTempDir('ld39-sym-');
    const linkPath = path.join(linkDir, 'codex-review-link.mjs');
    let symlinkCreated = false;
    try {
      fs.symlinkSync(SCRIPT_PATH, linkPath);
      symlinkCreated = true;
    } catch { /* Windows without Developer Mode / admin privilege may return EPERM. */ }
    if (symlinkCreated) {
      const res = spawnSync(process.execPath, [linkPath, '--help'], { encoding: 'utf8' });
      assert.equal(res.status, 0);
      assert.match(res.stdout, /Usage: node codex-review\.mjs/);
    }
  });
});
