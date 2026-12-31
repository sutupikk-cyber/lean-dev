import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import {
  initGitRepo,
  MOCK_CODEX_PATH,
  parseSingleMeta,
  resolveScriptPath,
} from './fixtures/mock-codex.mjs';

const SCRIPT_PATH = resolveScriptPath();
const tempDirs = [];

function makeTempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

after(() => {
  for (const dir of tempDirs) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});

describe('codex-review plan subcommand end-to-end CLI contracts', () => {
  it('emits single startup_error META for non-Git repo, empty stdin, cap overflow, invalid --max-rounds, and invalid sandbox (CI-offline with mock)', () => {
    const nonGit = makeTempDir('ld4-nongit-');
    const gitWhere = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', ['git'], { encoding: 'utf8', shell: false });
    const gitOnlyPath = gitWhere.status === 0
      ? path.dirname(gitWhere.stdout.trim().split(/\r?\n/)[0].trim())
      : (process.env.PATH || '');

    const resNonGit = spawnSync(process.execPath, [SCRIPT_PATH, 'plan', '--repo', nonGit, '--plan-stdin'], {
      input: '# Plan\n',
      env: { ...process.env, CODEX_CLI_EXE: MOCK_CODEX_PATH, PATH: gitOnlyPath },
      encoding: 'utf8',
    });
    assert.equal(resNonGit.status, 2);
    assert.match(resNonGit.stderr, /Not inside a Git repository/);
    const nonGitMeta = parseSingleMeta(resNonGit.stdout);
    assert.equal(nonGitMeta.review_status, 'startup_error');
    assert.equal(nonGitMeta.error_category, 'startup_error');
    assert.equal(nonGitMeta.plan_source, 'stdin');
    assert.equal(nonGitMeta.archive_path, null);

    const repo = makeTempDir('ld4-empty-');
    initGitRepo(repo);
    const resEmpty = spawnSync(process.execPath, [SCRIPT_PATH, 'plan', '--repo', repo, '--plan-stdin'], {
      input: '   \n ',
      env: { ...process.env, CODEX_CLI_EXE: MOCK_CODEX_PATH },
      encoding: 'utf8',
    });
    assert.equal(resEmpty.status, 2);
    assert.equal(parseSingleMeta(resEmpty.stdout).review_status, 'startup_error');
    assert.match(resEmpty.stderr, /Plan text is empty/);

    const resCap = spawnSync(process.execPath, [SCRIPT_PATH, 'plan', '--repo', repo, '--round', '3'], {
      env: { ...process.env, CODEX_CLI_EXE: MOCK_CODEX_PATH },
      encoding: 'utf8',
    });
    assert.equal(resCap.status, 2);
    const capMeta = parseSingleMeta(resCap.stdout);
    assert.equal(capMeta.review_status, 'startup_error');
    assert.equal(capMeta.round, 3);
    assert.equal(capMeta.max_rounds, 2);

    const resBadMax = spawnSync(process.execPath, [SCRIPT_PATH, 'plan', '--repo', repo, '--round', '6', '--max-rounds', '6'], {
      env: { ...process.env, CODEX_CLI_EXE: MOCK_CODEX_PATH },
      encoding: 'utf8',
    });
    assert.equal(resBadMax.status, 2);
    assert.match(resBadMax.stderr, /Allowed values: 2 \(default\) or 5/);
    assert.equal(parseSingleMeta(resBadMax.stdout).review_status, 'startup_error');

    if (process.platform === 'win32') {
      const resBadSandbox = spawnSync(process.execPath, [SCRIPT_PATH, 'plan', '--repo', repo, '--plan-stdin'], {
        input: '# Plan\n',
        env: { ...process.env, CODEX_CLI_EXE: MOCK_CODEX_PATH, CODEX_WINDOWS_SANDBOX: 'bogus' },
        encoding: 'utf8',
      });
      assert.equal(resBadSandbox.status, 2);
      assert.match(resBadSandbox.stderr, /Invalid CODEX_WINDOWS_SANDBOX/);
      assert.equal(parseSingleMeta(resBadSandbox.stdout).review_status, 'startup_error');
    }
  });

  it('classifies quota exhaustion replay and task_complete.error as engine_error with no archive', () => {
    const repo = makeTempDir('ld4-quota-');
    initGitRepo(repo);
    for (const mode of ['quota_exhausted_replay', 'quota_exhausted_exit0']) {
      const res = spawnSync(process.execPath, [SCRIPT_PATH, 'plan', '--repo', repo, '--plan-stdin'], {
        input: '# Plan\n- Check quota replay\n',
        env: { ...process.env, CODEX_CLI_EXE: MOCK_CODEX_PATH, MOCK_CODEX_MODE: mode },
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
      env: { ...process.env, CODEX_CLI_EXE: MOCK_CODEX_PATH, MOCK_CODEX_MODE: 'final_approve_with_task_complete_error' },
      encoding: 'utf8',
    });
    assert.notEqual(tcErr.status, 0);
    const tcMeta = parseSingleMeta(tcErr.stdout);
    assert.equal(tcMeta.review_status, 'engine_error');
    assert.equal(tcMeta.verdict, null);
    assert.equal(tcMeta.archive_path, null);
  });

  it('exits 5 (missing_final_answer) for commentary-only or tool-trailing output', () => {
    const repo = makeTempDir('ld4-nofinal-');
    initGitRepo(repo);
    for (const mode of ['commentary_only_exit0', 'untagged_then_tool_exit0']) {
      const res = spawnSync(process.execPath, [SCRIPT_PATH, 'plan', '--repo', repo, '--plan-stdin'], {
        input: '# Plan\n- Missing final answer\n',
        env: { ...process.env, CODEX_CLI_EXE: MOCK_CODEX_PATH, MOCK_CODEX_MODE: mode },
        encoding: 'utf8',
      });
      assert.equal(res.status, 5, res.stderr);
      const meta = parseSingleMeta(res.stdout);
      assert.equal(meta.review_status, 'missing_final_answer');
      assert.equal(meta.error_category, 'missing_final_answer');
      assert.equal(meta.archive_path, null);
      assert.equal(fs.existsSync(path.join(repo, '_reviews')), false);
    }
  });

  it('covers invalid_verdict (3), guard_failed (4), approve/reject/legacy (0), and archive format', () => {
    const repo = makeTempDir('ld4-states-');
    initGitRepo(repo);

    const badV = spawnSync(process.execPath, [SCRIPT_PATH, 'plan', '--repo', repo, '--plan-stdin'], {
      input: '# Plan',
      env: { ...process.env, CODEX_CLI_EXE: MOCK_CODEX_PATH, MOCK_CODEX_MODE: 'final_missing_verdict' },
      encoding: 'utf8',
    });
    assert.equal(badV.status, 3);
    assert.equal(parseSingleMeta(badV.stdout).review_status, 'invalid_verdict');

    const okApprove = spawnSync(process.execPath, [SCRIPT_PATH, 'plan', '--repo', repo, '--task', 'alpha', '--round', '1', '--plan-stdin'], {
      input: '# Plan',
      env: { ...process.env, CODEX_CLI_EXE: MOCK_CODEX_PATH, MOCK_CODEX_MODE: 'final_approve' },
      encoding: 'utf8',
    });
    assert.equal(okApprove.status, 0, okApprove.stderr);
    const appMeta = parseSingleMeta(okApprove.stdout);
    assert.equal(appMeta.review_status, 'approved');
    assert.equal(appMeta.verdict, 'APPROVE');
    assert.ok(appMeta.archive_path && appMeta.archive_path.startsWith('_reviews/plan-alpha-r1-a'));
    const archived = fs.readFileSync(path.join(repo, appMeta.archive_path), 'utf8');
    assert.match(archived, /^---\nengine: codex\nmode: plan\ntask: alpha\nround: 1\nmax_rounds: 2\n/);

    const okReject = spawnSync(process.execPath, [SCRIPT_PATH, 'plan', '--repo', repo, '--plan-stdin'], {
      input: '# Plan',
      env: { ...process.env, CODEX_CLI_EXE: MOCK_CODEX_PATH, MOCK_CODEX_MODE: 'final_reject' },
      encoding: 'utf8',
    });
    assert.equal(okReject.status, 0, okReject.stderr);
    const rejMeta = parseSingleMeta(okReject.stdout);
    assert.equal(rejMeta.review_status, 'rejected');
    assert.equal(rejMeta.verdict, 'REJECT');

    const okLegacy = spawnSync(process.execPath, [SCRIPT_PATH, 'plan', '--repo', repo, '--plan-stdin'], {
      input: '# Plan',
      env: { ...process.env, CODEX_CLI_EXE: MOCK_CODEX_PATH, MOCK_CODEX_MODE: 'legacy_untagged_approve' },
      encoding: 'utf8',
    });
    assert.equal(okLegacy.status, 0, okLegacy.stderr);
    assert.equal(parseSingleMeta(okLegacy.stdout).review_status, 'approved');

    const mut = spawnSync(process.execPath, [SCRIPT_PATH, 'plan', '--repo', repo, '--plan-stdin'], {
      input: '# Plan',
      env: { ...process.env, CODEX_CLI_EXE: MOCK_CODEX_PATH, MOCK_CODEX_MODE: 'mutate' },
      encoding: 'utf8',
    });
    assert.equal(mut.status, 4);
    const mutMeta = parseSingleMeta(mut.stdout);
    assert.equal(mutMeta.review_status, 'guard_failed');
    assert.equal(mutMeta.working_tree_unchanged, false);
    assert.ok(mutMeta.changed_files.includes('file:mutated.tmp'));
  });

  it('preserves UTF-8 Chinese stdin across platforms, Windows .cmd shims, and symlink entrypoints', () => {
    const repo = makeTempDir('ld4-piperepo-');
    initGitRepo(repo);
    const scratch = makeTempDir('ld4-psrun-');
    const recordFile = path.join(scratch, 'ps-rec.json');
    const sampleText = '中文方案实测：抗追加式腐化优先重写 + 黑盒契约测试 + 无打分外审';

    if (process.platform === 'win32') {
      const ps1 = path.join(scratch, 'pipe.ps1');
      const bom = Buffer.from([0xEF, 0xBB, 0xBF]);
      const body = [
        '$OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
        `$env:CODEX_CLI_EXE = '${MOCK_CODEX_PATH}'`,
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
      assert.equal(parseSingleMeta(psRes.stdout).plan_source, 'stdin');

      // Windows .cmd shim with spaces preserves quotes on -c arguments
      const cmdDir = makeTempDir('ld4 cmd space ');
      const recorder = path.join(cmdDir, 'args-recorder.mjs');
      const recordOut = path.join(cmdDir, 'recorded.json');
      fs.writeFileSync(
        recorder,
        [
          "import fs from 'node:fs';",
          'const args = process.argv.slice(2);',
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
      const cmdRes = spawnSync(process.execPath, [SCRIPT_PATH, 'plan', '--repo', repo, '--plan-stdin'], {
        input: '# Plan via cmd shim\n',
        env: { ...process.env, CODEX_CLI_EXE: shimPath },
        encoding: 'utf8',
      });
      assert.equal(cmdRes.status, 0, cmdRes.stderr);
      const recordedArgs = JSON.parse(fs.readFileSync(recordOut, 'utf8'));
      assert.equal(recordedArgs.includes('windows.sandbox="unelevated"'), true);
      assert.equal(recordedArgs.includes('approval_policy="never"'), true);
      assert.equal(recordedArgs.includes('web_search="disabled"'), true);
    } else {
      const res = spawnSync(process.execPath, [SCRIPT_PATH, 'plan', '--repo', repo, '--task', 'posix', '--round', '1', '--plan-stdin'], {
        input: `${sampleText}\n`,
        env: { ...process.env, CODEX_CLI_EXE: MOCK_CODEX_PATH, MOCK_CODEX_MODE: 'final_approve', MOCK_RECORD_FILE: recordFile },
        encoding: 'utf8',
      });
      assert.equal(res.status, 0, res.stderr);
      assert.equal(parseSingleMeta(res.stdout).plan_source, 'stdin');
    }

    const rec = JSON.parse(fs.readFileSync(recordFile, 'utf8'));
    assert.match(rec.promptText, /中文方案实测：抗追加式腐化优先重写 \+ 黑盒契约测试 \+ 无打分外审/);

    // Symlink-safe main-module detection (skip cleanly if OS forbids unprivileged symlink)
    const linkDir = makeTempDir('ld4-sym-');
    const linkPath = path.join(linkDir, 'codex-review-link.mjs');
    let symlinkCreated = false;
    try {
      fs.symlinkSync(SCRIPT_PATH, linkPath);
      symlinkCreated = true;
    } catch {
      // Windows without Developer Mode / admin privilege may return EPERM.
    }
    if (symlinkCreated) {
      const symRes = spawnSync(process.execPath, [linkPath, '--help'], { encoding: 'utf8' });
      assert.equal(symRes.status, 0);
      assert.match(symRes.stdout, /Usage: node codex-review\.mjs/);
    }
  });
});
