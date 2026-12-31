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

function runCli(args, { input = '', mode, recordFile } = {}) {
  const env = { ...process.env, CODEX_CLI_EXE: MOCK_CODEX_PATH };
  if (mode) env.MOCK_CODEX_MODE = mode;
  if (recordFile) env.MOCK_RECORD_FILE = recordFile;
  return spawnSync(process.execPath, [SCRIPT_PATH, ...args], { input, env, encoding: 'utf8' });
}

after(() => {
  for (const dir of tempDirs) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});

describe('codex-review check, ask, review, and redteam CLI contracts', () => {
  it('supports --help and check JSON output', () => {
    const help = spawnSync(process.execPath, [SCRIPT_PATH, '--help'], { encoding: 'utf8' });
    assert.equal(help.status, 0);
    assert.match(help.stdout, /<check\|plan\|ask\|review\|redteam>/);
    assert.match(help.stdout, /--brief-stdin/);
    assert.match(help.stdout, /--brief-file/);
    assert.match(help.stdout, /--draft-stdin/);
    assert.match(help.stdout, /--draft-file/);

    const chk = runCli(['check']);
    assert.equal(chk.status, 0, chk.stderr);
    const json = JSON.parse(chk.stdout.trim());
    assert.equal(json.ok, true);
    assert.ok('gpt-6.3-astra' in json.models);
  });

  it('ask handles blind second-opinion outputs, final-answer guard, quota errors, and mutation guard', () => {
    const gitRepo = makeTempDir('ld4-askgit-');
    initGitRepo(gitRepo);
    const nonGit = makeTempDir('ld4-asknongit-');
    const scratch = makeTempDir('ld4-askscratch-');
    const recFile = path.join(scratch, 'ask-rec.json');
    const briefFile = path.join(scratch, 'brief.md');
    fs.writeFileSync(briefFile, 'Question: evaluate A vs B.\nConstraints: keep tests green.\n', 'utf8');

    const ok = runCli(['ask', '--repo', gitRepo, '--brief-stdin'], {
      input: 'Original question: A vs B.\nLocal path: README.md\nExternal evidence: none.',
      mode: 'final_missing_verdict',
      recordFile: recFile,
    });
    assert.equal(ok.status, 0, ok.stderr);
    const meta = parseSingleMeta(ok.stdout);
    assert.equal(meta.mode, 'ask');
    assert.equal(meta.task, 'ask');
    assert.equal(meta.plan_source, 'brief_stdin');
    assert.equal(meta.review_status, 'answered');
    assert.equal(meta.verdict, null);
    assert.equal(meta.verdict_error, null);
    assert.equal(meta.error_category, null);
    assert.equal(meta.cap_reached, false);
    assert.equal(meta.working_tree_unchanged, true);
    assert.equal(meta.archive_path, null);
    assert.equal(fs.existsSync(path.join(gitRepo, '_reviews')), false);
    assert.match(ok.stdout, /Reviewed the plan and found minor suggestions only\./);

    const rec = JSON.parse(fs.readFileSync(recFile, 'utf8'));
    assert.match(rec.promptText, /无草案盲审独立第二意见/);
    assert.match(rec.promptText, /\[Question Brief, Constraints, Local Paths & External Evidence\]/);
    assert.equal(rec.promptText.includes('Re-Review Context'), false);

    const ng = runCli(
      ['ask', '--repo', nonGit, '--effort', 'medium', '--skip-git-repo-check', '--brief-file', briefFile],
      { mode: 'final_approve' },
    );
    assert.equal(ng.status, 0, ng.stderr);
    const ngMeta = parseSingleMeta(ng.stdout);
    assert.equal(ngMeta.review_status, 'answered');
    assert.equal(ngMeta.verdict, null);
    assert.equal(ngMeta.plan_source, 'brief_file');
    assert.equal(ngMeta.effort, 'medium');
    assert.equal(ngMeta.snapshot_skipped, true);

    const legacy = runCli(['ask', '--repo', gitRepo, '--brief-stdin'], {
      input: 'Legacy test brief',
      mode: 'legacy_untagged_approve',
    });
    assert.equal(legacy.status, 0, legacy.stderr);
    const legacyMeta = parseSingleMeta(legacy.stdout);
    assert.equal(legacyMeta.review_status, 'answered');
    assert.equal(legacyMeta.verdict, null);
    assert.equal(legacyMeta.had_final_answer, true);

    const custom = runCli(['ask', '--repo', gitRepo, '--prompt-stdin'], {
      input: 'Custom blind question about README.md',
      mode: 'final_missing_verdict',
    });
    assert.equal(custom.status, 0, custom.stderr);
    const customMeta = parseSingleMeta(custom.stdout);
    assert.equal(customMeta.review_status, 'answered');
    assert.equal(customMeta.plan_source, 'custom_prompt');

    for (const badMode of ['commentary_only_exit0', 'untagged_then_tool_exit0']) {
      const miss = runCli(['ask', '--repo', gitRepo, '--brief-stdin'], { input: 'Brief', mode: badMode });
      assert.equal(miss.status, 5, `${badMode}: expected exit 5`);
      const missMeta = parseSingleMeta(miss.stdout);
      assert.equal(missMeta.review_status, 'missing_final_answer');
      assert.equal(missMeta.had_final_answer, false);
      assert.equal(missMeta.archive_path, null);
    }

    const quota = runCli(['ask', '--repo', gitRepo, '--brief-stdin'], { input: 'Brief', mode: 'quota_exhausted_replay' });
    assert.notEqual(quota.status, 0);
    const quotaMeta = parseSingleMeta(quota.stdout);
    assert.equal(quotaMeta.review_status, 'engine_error');
    assert.equal(quotaMeta.error_category, 'quota_exhausted');

    const mutRepo = makeTempDir('ld4-askmut-');
    initGitRepo(mutRepo);
    const mut = runCli(['ask', '--repo', mutRepo, '--brief-stdin'], { input: 'Brief', mode: 'mutate' });
    assert.equal(mut.status, 4);
    const mutMeta = parseSingleMeta(mut.stdout);
    assert.equal(mutMeta.mode, 'ask');
    assert.equal(mutMeta.review_status, 'guard_failed');
    assert.equal(mutMeta.archive_path, null);
  });

  it('review and redteam keep distinct prompts, enforce strict verdicts, and guard against mutations', () => {
    const gitRepo = makeTempDir('ld4-revgit-');
    initGitRepo(gitRepo);
    const nonGit = makeTempDir('ld4-revnongit-');
    const scratch = makeTempDir('ld4-revscratch-');
    const revRecFile = path.join(scratch, 'rev-rec.json');
    const rtRecFile = path.join(scratch, 'rt-rec.json');
    const draftFile = path.join(scratch, 'draft.md');
    fs.writeFileSync(draftFile, 'Draft file body: compare options.\n', 'utf8');

    const revOk = runCli(['review', '--repo', gitRepo, '--draft-stdin'], {
      input: 'Decision draft: evaluate toolchain A vs B.\nLocal path: README.md',
      mode: 'final_approve',
      recordFile: revRecFile,
    });
    assert.equal(revOk.status, 0, revOk.stderr);
    const revMeta = parseSingleMeta(revOk.stdout);
    assert.equal(revMeta.mode, 'review');
    assert.equal(revMeta.plan_source, 'draft_stdin');
    assert.equal(revMeta.review_status, 'approved');
    assert.equal(revMeta.verdict, 'APPROVE');
    assert.equal(revMeta.archive_path, null);
    assert.equal(fs.existsSync(path.join(gitRepo, '_reviews')), false);
    const revRec = JSON.parse(fs.readFileSync(revRecFile, 'utf8'));
    assert.match(revRec.promptText, /立场中立、核查从严/);
    assert.match(revRec.promptText, /\[Decision Draft, Local Paths & External Evidence\]/);
    assert.equal(revRec.promptText.includes('反方压力测试审阅人'), false);

    const rtOk = runCli(['redteam', '--repo', gitRepo, '--draft-stdin'], {
      input: 'Decision draft: stress-test option A.',
      mode: 'final_approve',
      recordFile: rtRecFile,
    });
    assert.equal(rtOk.status, 0, rtOk.stderr);
    const rtMeta = parseSingleMeta(rtOk.stdout);
    assert.equal(rtMeta.mode, 'redteam');
    assert.equal(rtMeta.plan_source, 'draft_stdin');
    assert.equal(rtMeta.round, 1);
    assert.equal(rtMeta.max_rounds, 1);
    assert.equal(rtMeta.working_tree_unchanged, true);
    assert.equal(rtMeta.archive_path, null);
    assert.match(rtOk.stdout, /All 4 hard-blocker checks passed\./);
    const rtRec = JSON.parse(fs.readFileSync(rtRecFile, 'utf8'));
    assert.match(rtRec.promptText, /反方压力测试审阅人/);
    assert.match(rtRec.promptText, /\[Decision Draft, Local Paths & External Evidence\]/);
    assert.equal(rtRec.promptText.includes('立场中立、核查从严'), false);
    assert.equal(rtRec.promptText.includes('Re-Review Context'), false);
    assert.ok(rtRec.args.includes('model_reasoning_effort="high"'));

    const revRej = runCli(
      ['review', '--repo', nonGit, '--effort', 'medium', '--timeout', '900', '--skip-git-repo-check', '--draft-file', draftFile],
      { mode: 'final_reject' },
    );
    assert.equal(revRej.status, 0, revRej.stderr);
    const revRejMeta = parseSingleMeta(revRej.stdout);
    assert.equal(revRejMeta.mode, 'review');
    assert.equal(revRejMeta.verdict, 'REJECT');
    assert.equal(revRejMeta.cap_reached, true);
    assert.equal(revRejMeta.snapshot_skipped, true);

    const revBad = runCli(['review', '--repo', gitRepo, '--draft-stdin'], {
      input: 'Draft missing verdict',
      mode: 'final_missing_verdict',
    });
    assert.equal(revBad.status, 3);
    assert.equal(parseSingleMeta(revBad.stdout).review_status, 'invalid_verdict');

    const neutral = runCli(['redteam', '--repo', gitRepo, '--prompt-stdin'], {
      input: 'Objective independent check of README.md',
      mode: 'final_approve',
    });
    assert.equal(neutral.status, 0, neutral.stderr);
    assert.equal(parseSingleMeta(neutral.stdout).plan_source, 'custom_prompt');

    for (const mode of ['review', 'redteam']) {
      const mutRepo = makeTempDir(`ld4-${mode}mut-`);
      initGitRepo(mutRepo);
      const mut = runCli([mode, '--repo', mutRepo, '--draft-stdin'], { input: 'Draft', mode: 'mutate' });
      assert.equal(mut.status, 4);
      const mutMeta = parseSingleMeta(mut.stdout);
      assert.equal(mutMeta.mode, mode);
      assert.equal(mutMeta.review_status, 'guard_failed');
      assert.equal(mutMeta.archive_path, null);
    }
  });

  it('rejects cross-mode and invalid flag combinations with exit 2 and exact meta.mode', () => {
    const repo = makeTempDir('ld4-bad-');
    initGitRepo(repo);
    const scratch = makeTempDir('ld4-badfile-');
    const sampleFile = path.join(scratch, 'input.md');
    const missingFile = path.join(scratch, 'missing.md');
    fs.writeFileSync(sampleFile, 'Sample text\n', 'utf8');

    const cases = [
      ['ask resume', ['ask', '--repo', repo, '--resume', 'thr-1', '--brief-stdin'], 'Brief'],
      ['ask round 2', ['ask', '--repo', repo, '--round', '2', '--brief-stdin'], 'Brief'],
      ['ask max-rounds 2', ['ask', '--repo', repo, '--max-rounds', '2', '--brief-stdin'], 'Brief'],
      ['ask timeout 0', ['ask', '--repo', repo, '--timeout', '0', '--brief-stdin'], 'Brief'],
      ['ask plan-stdin', ['ask', '--repo', repo, '--plan-stdin'], 'Plan'],
      ['ask draft-stdin', ['ask', '--repo', repo, '--draft-stdin'], 'Draft'],
      ['ask draft-file', ['ask', '--repo', repo, '--draft-file', sampleFile], ''],
      ['ask missing source', ['ask', '--repo', repo], ''],
      ['ask double source', ['ask', '--repo', repo, '--brief-stdin', '--brief-file', sampleFile], 'Brief'],
      ['ask empty brief', ['ask', '--repo', repo, '--brief-stdin'], '  \n '],
      ['ask missing brief-file', ['ask', '--repo', repo, '--brief-file', missingFile], ''],
      ['review resume', ['review', '--repo', repo, '--resume', 'thr-1', '--draft-stdin'], 'Draft'],
      ['review round 2', ['review', '--repo', repo, '--round', '2', '--draft-stdin'], 'Draft'],
      ['review max-rounds 2', ['review', '--repo', repo, '--max-rounds', '2', '--draft-stdin'], 'Draft'],
      ['review plan-stdin', ['review', '--repo', repo, '--plan-stdin'], 'Plan'],
      ['review brief-stdin', ['review', '--repo', repo, '--brief-stdin'], 'Brief'],
      ['review brief-file', ['review', '--repo', repo, '--brief-file', sampleFile], ''],
      ['review missing source', ['review', '--repo', repo], ''],
      ['review double source', ['review', '--repo', repo, '--draft-stdin', '--draft-file', sampleFile], 'Draft'],
      ['review empty draft', ['review', '--repo', repo, '--draft-stdin'], '  \n '],
      ['redteam resume', ['redteam', '--repo', repo, '--resume', 'thr-1', '--draft-stdin'], 'Draft'],
      ['redteam round 2', ['redteam', '--repo', repo, '--round', '2', '--draft-stdin'], 'Draft'],
      ['redteam max-rounds 2', ['redteam', '--repo', repo, '--max-rounds', '2', '--draft-stdin'], 'Draft'],
      ['redteam timeout 0', ['redteam', '--repo', repo, '--timeout', '0', '--draft-stdin'], 'Draft'],
      ['redteam plan-stdin', ['redteam', '--repo', repo, '--plan-stdin'], 'Plan'],
      ['redteam plan-file', ['redteam', '--repo', repo, '--plan-file', sampleFile], ''],
      ['redteam brief-stdin', ['redteam', '--repo', repo, '--brief-stdin'], 'Brief'],
      ['redteam brief-file', ['redteam', '--repo', repo, '--brief-file', sampleFile], ''],
      ['redteam missing source', ['redteam', '--repo', repo], ''],
      ['redteam double source', ['redteam', '--repo', repo, '--draft-stdin', '--draft-file', sampleFile], 'Draft'],
      ['redteam empty draft', ['redteam', '--repo', repo, '--draft-stdin'], '  \n '],
      ['plan draft-stdin', ['plan', '--repo', repo, '--draft-stdin'], 'Draft'],
      ['plan draft-file', ['plan', '--repo', repo, '--draft-file', sampleFile], ''],
      ['plan brief-stdin', ['plan', '--repo', repo, '--brief-stdin'], 'Brief'],
      ['plan brief-file', ['plan', '--repo', repo, '--brief-file', sampleFile], ''],
    ];
    for (const [label, args, input] of cases) {
      const bad = runCli(args, { input });
      assert.equal(bad.status, 2, `${label}: expected exit 2, got ${bad.status} (${bad.stderr})`);
      const meta = parseSingleMeta(bad.stdout);
      assert.equal(meta.mode, args[0], `${label}: expected mode ${args[0]}, got ${meta.mode}`);
      assert.equal(meta.review_status, 'startup_error', `${label}: expected startup_error`);
      assert.equal(meta.archive_path, null, `${label}: expected null archive_path`);
    }
  });
});
