import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import { initGitRepo, resolveScriptPath } from './fixtures/mock-codex.mjs';

const SCRIPT_PATH = resolveScriptPath();
const mod = await import(pathToFileURL(SCRIPT_PATH).href);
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

describe('codex-review public exports, cross-platform helpers, and pure unit contracts', () => {
  it('re-exports all 17 public symbols from thin entry module', () => {
    const expectedExports = [
      'CODEX_ISOLATION_FLAGS',
      'getCodexIsolationFlags',
      'CliError',
      'getDefaultModel',
      'findCodexInPath',
      'resolveCodexExe',
      'buildWinCmdLine',
      'snapshotRepo',
      'diffSnapshots',
      'renderPrompt',
      'parseArgs',
      'parseCodexJsonl',
      'selectFinalText',
      'parseStrictVerdict',
      'classifyCodexError',
      'buildCodexArgs',
      'archiveReview',
    ];
    for (const sym of expectedExports) {
      assert.equal(sym in mod, true, `Missing public export: ${sym}`);
    }
    assert.equal(mod.CODEX_ISOLATION_FLAGS.includes('web_search="disabled"'), true);
  });

  it('handles platform-aware isolation flags, opt-in exe cache, PATH resolution, and Windows cmd quoting', () => {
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
    const missingExe = path.join(makeTempDir('ld4-miss-'), 'nope-codex.exe');
    assert.throws(() => mod.resolveCodexExe({ env: { CODEX_CLI_EXE: missingExe }, platform: 'linux' }), (err) => err.exitCode === 2);

    // Default resolution does NOT trust shared os.tmpdir()/codex-cli-exe.cache
    const fakeSharedCache = path.join(os.tmpdir(), 'codex-cli-exe.cache');
    const decoyDir = makeTempDir('ld4-decoy-');
    const decoyExe = path.join(decoyDir, 'decoy-codex.exe');
    fs.writeFileSync(decoyExe, 'decoy', 'utf8');
    let wroteSharedCache = false;
    if (!fs.existsSync(fakeSharedCache)) {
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
    const binDir = makeTempDir('ld4-winbin-');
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

    if (process.platform !== 'win32') {
      const posixBin = makeTempDir('ld4-posixbin-');
      const exePath = path.join(posixBin, 'codex');
      fs.writeFileSync(exePath, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
      assert.equal(mod.findCodexInPath({ env: { PATH: posixBin }, platform: process.platform }), exePath);
    }

    // buildWinCmdLine rejects control chars
    assert.throws(() => mod.buildWinCmdLine('C:\\dir\\codex.cmd', ['ok\nInjected']), (err) => err.exitCode === 2);
    assert.throws(() => mod.buildWinCmdLine('C:\\dir\\codex.cmd', ['ok\rbad']), (err) => err.exitCode === 2);
    assert.throws(() => mod.buildWinCmdLine('C:\\dir\\codex.cmd', ['ok\0bad']), (err) => err.exitCode === 2);
  });

  it('renderPrompt builds re-review scope lock without legacy score formulas and isolates all 4 modes', () => {
    const out = mod.renderPrompt(
      { task: 'plan', round: 2, maxRounds: 2, resume: 'thr-123', planText: '# Plan' },
      'Base rubric',
    );
    assert.equal(/<\s*15\b/.test(out), false);
    assert.equal(/频率\s*[×x*]\s*严重度/.test(out), false);
    assert.match(out, /\[Re-Review Context — Round 2\/2 Scope Lock\]/);
    assert.match(out, /FINAL ROUND:/);
    assert.match(out, /4 blocking criteria/);
    assert.match(out, /pure formal\/wording\/line-count/);
    assert.match(out, /Non-Goals/);
    assert.match(out, /latest user corrections/);
    assert.match(out, /APPROVE/);

    const fromDefault = mod.renderPrompt({ mode: 'plan', task: 't1', round: 1, maxRounds: 2, planText: '# Body' });
    assert.match(fromDefault, /VERDICT: APPROVE/);
    const premise = fromDefault.indexOf('前提与收益');
    assert.ok(premise >= 0 && premise < fromDefault.indexOf('唯一阻塞判据'));
    assert.match(fromDefault, /业务仓.*既有约束.*体积测试/);
    assert.doesNotMatch(fromDefault, /Re-Review Context/);
    assert.match(fromDefault, /\[Plan Under Review — Inline Plan Text\]/);

    const askPrompt = mod.renderPrompt({ mode: 'ask', task: 'ask', round: 1, maxRounds: 1, briefText: 'Question: A vs B?' });
    assert.match(askPrompt, /\[Question Brief, Constraints, Local Paths & External Evidence\]/);
    assert.equal(askPrompt.includes('VERDICT: APPROVE'), false);

    const reviewPrompt = mod.renderPrompt({ mode: 'review', task: 'review', round: 1, maxRounds: 1, draftText: 'Draft: choose A' });
    assert.match(reviewPrompt, /\[Decision Draft, Local Paths & External Evidence\]/);
    assert.match(reviewPrompt, /VERDICT: APPROVE/);
    assert.match(reviewPrompt, /真实调用.*回滚/);
    assert.doesNotMatch(reviewPrompt, /Plan Under Review|Re-Review Context/);

    assert.throws(() => mod.renderPrompt({ mode: 'invalid', task: 'x' }), mod.CliError);
  });

  it('requires evidence of unmitigated impact in plan rubric and places FINAL ROUND only at cap', () => {
    const prompt = mod.renderPrompt({ mode: 'plan', task: 'triage', round: 1, planText: 'Candidate' });
    const [rubric, plan] = prompt.split('[Plan Under Review — Inline Plan Text]\n');
    assert.equal(plan, 'Candidate');
    assert.match(rubric, /既有.*(?:保护|核对).*为何.*补救/);
    assert.match(rubric, /(?:模拟|构造).*反例.*(?:触发|实际)/);
    assert.match(rubric, /(?:零项|零发现).*APPROVE/);
    assert.match(rubric, /(?:高损|不可逆).*历史.*(?:零次|事故)/);

    for (const maxRounds of [2, 5]) {
      for (let round = 2; round <= maxRounds; round += 1) {
        const opts = { mode: 'plan', task: 'triage', round, maxRounds, resume: 'thread', planText: 'Revision' };
        const rendered = mod.renderPrompt(opts);
        const marker = `[Re-Review Context — Round ${round}/${maxRounds} Scope Lock]`;
        const [, scope] = rendered.split(marker);
        assert.ok(scope, marker);
        assert.match(scope, /existing safeguards/i);
        assert.match(scope, /optional mechanism/i);
        if (round < maxRounds) {
          assert.doesNotMatch(scope, /FINAL ROUND:|permission to extend/i);
          continue;
        }
        const final = scope.split('FINAL ROUND:')[1];
        assert.ok(final, marker);
        assert.match(final, /REJECT.*technical/i);
        assert.match(final, /business decision.*permission to extend/i);
      }
    }
    for (const mode of ['ask', 'review', 'redteam']) {
      const rendered = mod.renderPrompt({ mode, task: 'triage', round: 1, maxRounds: 1 });
      assert.doesNotMatch(rendered, /Scope Lock|FINAL ROUND:/);
    }
  });

  it('parseArgs enforces plan --max-rounds 2|5 and one-shot mode boundaries', () => {
    const repo = makeTempDir('ld4-args-');
    const parsedPlan = mod.parseArgs(['--repo', repo, '--max-rounds', '5'], { readStdin: false, mode: 'plan' });
    assert.equal(parsedPlan.mode, 'plan');
    assert.equal(parsedPlan.maxRounds, 5);
    assert.equal(parsedPlan.effort, 'high');
    assert.equal(parsedPlan.timeoutSec, 600);

    for (const [mode, flag] of [['ask', '--brief-stdin'], ['review', '--draft-stdin'], ['redteam', '--draft-stdin']]) {
      const parsed = mod.parseArgs(['--repo', repo, flag], { readStdin: false, mode });
      assert.equal(parsed.mode, mode);
      assert.equal(parsed.timeoutSec, 900);
      assert.equal(parsed.noArchive, true);
      assert.equal(parsed.full, true);
      assert.equal(parsed.round, 1);
      assert.equal(parsed.maxRounds, 1);
    }

    assert.throws(() => mod.parseArgs(['--repo', repo, '--brief-stdin'], { readStdin: false, mode: 'invalid' }), mod.CliError);
    assert.throws(() => mod.parseArgs(['--repo', repo, '--max-rounds', '3'], { readStdin: false, mode: 'plan' }), /Allowed values: 2 \(default\) or 5/);
    assert.throws(() => mod.parseArgs(['--repo', repo, '--round', '3'], { readStdin: false, mode: 'plan' }), mod.CliError);
    assert.throws(() => mod.parseArgs(['--repo', repo, '--effort', 'invalid'], { readStdin: false, mode: 'plan' }), mod.CliError);
  });

  it('parseCodexJsonl (with taskCompleteFailed), selectFinalText, parseStrictVerdict, classifyCodexError, and snapshotRepo work deterministically', () => {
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
    assert.equal(mod.selectFinalText(commentaryOnly, 'Just thinking'), '');

    assert.deepEqual(mod.parseStrictVerdict('Body\nVERDICT: APPROVE'), { ok: true, verdict: 'APPROVE', reason: null });
    assert.equal(mod.parseStrictVerdict('VERDICT: APPROVE\nVERDICT: REJECT').ok, false);
    assert.equal(mod.parseStrictVerdict('No verdict line').ok, false);

    assert.equal(mod.classifyCodexError("You've hit your usage limit | usage_limit_exceeded", 'engine_error', 1).error_category, 'quota_exhausted');
    assert.equal(mod.classifyCodexError('no final answer', 'missing_final_answer', 0).error_category, 'missing_final_answer');
    assert.equal(mod.classifyCodexError('not git', 'startup_error', undefined).error_category, 'startup_error');
    assert.equal(mod.classifyCodexError('Warning: timeout fallback note', 'answered', 0).error_category, null);

    const repo = makeTempDir('ld4-snap-');
    initGitRepo(repo);
    const freshArgs = mod.buildCodexArgs({ model: 'gpt-6.3-astra', effort: 'high', repo, skipGitRepoCheck: false }, '/tmp/out.md');
    assert.equal(freshArgs[0], 'exec');
    assert.ok(freshArgs.includes('read-only'));

    const resumeArgs = mod.buildCodexArgs({ resume: 'thr-9', model: 'gpt-6.3-astra', effort: 'medium', repo, skipGitRepoCheck: true }, '/tmp/out.md');
    assert.deepEqual(resumeArgs.slice(0, 3), ['exec', 'resume', 'thr-9']);
    assert.ok(resumeArgs.includes('--skip-git-repo-check'));

    const before = mod.snapshotRepo(repo, false);
    fs.writeFileSync(path.join(repo, 'extra.txt'), 'changed\n', 'utf8');
    const afterSnap = mod.snapshotRepo(repo, false);
    assert.notEqual(before.hash, afterSnap.hash);
    assert.ok(mod.diffSnapshots(before, afterSnap).includes('file:extra.txt'));
    assert.equal(mod.snapshotRepo(makeTempDir('ld4-skip-'), true).skipped, true);
  });
});
