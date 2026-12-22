import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, '..');
const rulesEntry = process.env.GUARD_RULES_ENTRY
  ? path.resolve(process.env.GUARD_RULES_ENTRY)
  : path.resolve(__dirname, '..', 'lib', 'rules.js');

const {
  DEFAULT_CONFIG,
  detectMultiLinePythonC,
  evaluateToolCall,
  extractApplyPatchPaths,
  findUnquotedChainingOp,
  normalizeForCompare,
} = await import(pathToFileURL(rulesEntry).href);

function initTempGitRepo(rootDir, filesToCommit) {
  fs.mkdirSync(rootDir, { recursive: true });
  execFileSync('git', ['init', '-b', 'main'], { cwd: rootDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: rootDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: rootDir, stdio: 'ignore' });
  for (const [rel, content] of Object.entries(filesToCommit)) {
    const full = path.join(rootDir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
  execFileSync('git', ['add', '.'], { cwd: rootDir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: rootDir, stdio: 'ignore' });
}

describe('dsh-runtime-guard rules', () => {
  let tmpRoot;
  let handoverRepo;
  let siblingRepo;
  let normalRepo;

  before(() => {
    tmpRoot = path.join(pkgRoot, `.test-rules-sandbox-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
    fs.mkdirSync(tmpRoot, { recursive: true });
    handoverRepo = path.join(tmpRoot, 'proj');
    siblingRepo = path.join(tmpRoot, 'proj2');
    normalRepo = path.join(tmpRoot, 'dev_repo');

    initTempGitRepo(handoverRepo, {
      'PRD.md': '# PRD\n',
      'BUGS.md': '# BUGS\n',
      'src/app.py': 'print("hello")\n',
      'scripts/deploy.sh': '#!/bin/sh\necho ok\n',
      'pyproject.toml': '[project]\nname="x"\n',
    });
    fs.mkdirSync(path.join(handoverRepo, '_tmp'), { recursive: true });
    fs.writeFileSync(path.join(handoverRepo, '_tmp', 'probe.py'), 'print(1)\n', 'utf8');

    initTempGitRepo(siblingRepo, {
      'config.yaml': 'k: v\n',
    });

    initTempGitRepo(normalRepo, {
      'app.py': 'print("dev")\n',
    });
  });

  after(() => {
    if (tmpRoot && fs.existsSync(tmpRoot)) {
      const walk = (p) => {
        for (const entry of fs.readdirSync(p, { withFileTypes: true })) {
          const full = path.join(p, entry.name);
          if (entry.isDirectory()) walk(full);
          else { try { fs.chmodSync(full, 0o666); } catch {} }
        }
        try { fs.chmodSync(p, 0o777); } catch {}
      };
      walk(tmpRoot);
      fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });

  it('Rule 1: blocks tracked source edits (including .sh) in handover repos, allows BUGS.md, _tmp, and dev repos', () => {
    const blockedEdit = evaluateToolCall({
      name: 'edit',
      args: { file_path: path.join(handoverRepo, 'src', 'app.py') },
      sessionCwd: handoverRepo,
    });
    assert.equal(blockedEdit.deny, true);
    assert.equal(blockedEdit.rule, 'source-protect');
    assert.match(blockedEdit.reason, /lean-dev/);

    const blockedShell = evaluateToolCall({
      name: 'edit',
      args: { file_path: path.join(handoverRepo, 'scripts', 'deploy.sh') },
      sessionCwd: handoverRepo,
    });
    assert.equal(blockedShell.deny, true);
    assert.equal(blockedShell.rule, 'source-protect');

    const blockedPatch = evaluateToolCall({
      name: 'apply_patch',
      args: { input: '*** Begin Patch\n*** Update File: pyproject.toml\n@@\n*** End Patch' },
      sessionCwd: handoverRepo,
    });
    assert.equal(blockedPatch.deny, true);
    assert.equal(blockedPatch.rule, 'source-protect');

    const allowedBugs = evaluateToolCall({
      name: 'edit',
      args: { file_path: path.join(handoverRepo, 'BUGS.md') },
      sessionCwd: handoverRepo,
    });
    assert.equal(allowedBugs.deny, false);

    const allowedUntrackedTmp = evaluateToolCall({
      name: 'edit',
      args: { file_path: path.join(handoverRepo, '_tmp', 'probe.py') },
      sessionCwd: handoverRepo,
    });
    assert.equal(allowedUntrackedTmp.deny, false);

    const allowedDevRepo = evaluateToolCall({
      name: 'edit',
      args: { file_path: path.join(normalRepo, 'app.py') },
      sessionCwd: normalRepo,
    });
    assert.equal(allowedDevRepo.deny, false);

    const allowedExempt = evaluateToolCall({
      name: 'edit',
      args: { file_path: path.join(handoverRepo, 'src', 'app.py') },
      sessionCwd: handoverRepo,
      config: { ...DEFAULT_CONFIG, exemptProjects: [handoverRepo] },
    });
    assert.equal(allowedExempt.deny, false);
  });

  it('Rule 2: blocks cross-workspace writes including prefix-trap paths, allows sessionCwd and os.tmpdir', () => {
    const fsRoot = path.parse(path.resolve(process.cwd())).root;
    const fakeProj = path.join(fsRoot, 'dsh-guard-synthetic-root', 'proj');
    const fakeSibling = path.join(fsRoot, 'dsh-guard-synthetic-root', 'proj2');

    const blockedCross = evaluateToolCall({
      name: 'write',
      args: { file_path: path.join(fakeSibling, 'config.yaml') },
      sessionCwd: fakeProj,
    });
    assert.equal(blockedCross.deny, true);
    assert.equal(blockedCross.rule, 'cross-workspace');

    const blockedCrossPatch = evaluateToolCall({
      name: 'apply_patch',
      args: { input: `*** Begin Patch\n*** Update File: ${path.join(fakeSibling, 'config.yaml')}\n*** End Patch` },
      sessionCwd: fakeProj,
    });
    assert.equal(blockedCrossPatch.deny, true);
    assert.equal(blockedCrossPatch.rule, 'cross-workspace');

    const allowedInside = evaluateToolCall({
      name: 'write',
      args: { file_path: path.join(fakeProj, 'notes.md') },
      sessionCwd: fakeProj,
    });
    assert.equal(allowedInside.deny, false);

    const allowedTmp = evaluateToolCall({
      name: 'write',
      args: { file_path: path.join(os.tmpdir(), 'dsh-guard-ok.txt') },
      sessionCwd: fakeProj,
    });
    assert.equal(allowedTmp.deny, false);
  });

  it('Rule 3: blocks unquoted && / || and multi-line python -c when enabled, respects guardPwshSyntax: false', () => {
    assert.equal(DEFAULT_CONFIG.guardPwshSyntax, process.platform === 'win32');
    assert.equal(findUnquotedChainingOp('echo hi && echo bye'), '&&');
    assert.equal(findUnquotedChainingOp('Get-Date || exit 1'), '||');
    assert.equal(findUnquotedChainingOp("echo 'a && b'"), null);
    assert.equal(findUnquotedChainingOp('echo "a || b"'), null);
    assert.equal(findUnquotedChainingOp("@'\necho a && echo b\n'@ | Write-Output"), null);
    assert.equal(findUnquotedChainingOp('echo ok # && commented'), null);

    const blockedChain = evaluateToolCall({
      name: 'pwsh',
      args: { command: 'Set-Location ./work && ls' },
      config: { ...DEFAULT_CONFIG, guardPwshSyntax: true },
    });
    assert.equal(blockedChain.deny, true);
    assert.equal(blockedChain.rule, 'pwsh-chaining');

    const allowedWhenDisabled = evaluateToolCall({
      name: 'pwsh',
      args: { command: 'echo hi && echo bye' },
      config: { ...DEFAULT_CONFIG, guardPwshSyntax: false },
    });
    assert.equal(allowedWhenDisabled.deny, false);

    assert.equal(detectMultiLinePythonC('python -c "import sys\nprint(1)"'), true);
    assert.equal(detectMultiLinePythonC('python -c "print(1)"'), false);
    assert.equal(detectMultiLinePythonC("@'\nimport sys\nprint(1)\n'@ | python -"), false);

    const blockedPyC = evaluateToolCall({
      name: 'pwsh',
      args: { command: 'python -c "import os\nprint(os.getcwd())"' },
      config: { ...DEFAULT_CONFIG, guardPwshSyntax: true },
    });
    assert.equal(blockedPyC.deny, true);
    assert.equal(blockedPyC.rule, 'pwsh-python-c');

    const allowedPipe = evaluateToolCall({
      name: 'pwsh',
      args: { command: "$OutputEncoding = [System.Text.UTF8Encoding]::new($false)\n@'\nprint('a && b')\n'@ | python -" },
      config: { ...DEFAULT_CONFIG, guardPwshSyntax: true },
    });
    assert.equal(allowedPipe.deny, false);
  });

  it('Rule 4: caps new disposable temp .py scripts per session while allowing re-edits and non-.py files', () => {
    const state = { tempPyPaths: new Set() };
    for (let i = 1; i <= 3; i += 1) {
      const r = evaluateToolCall({
        name: 'write',
        args: { file_path: path.join(handoverRepo, '_tmp', `p${i}.py`) },
        sessionCwd: handoverRepo,
        sessionState: state,
      });
      assert.equal(r.deny, false);
    }

    const reEdit = evaluateToolCall({
      name: 'write',
      args: { file_path: path.join(handoverRepo, '_tmp', 'p1.py') },
      sessionCwd: handoverRepo,
      sessionState: state,
    });
    assert.equal(reEdit.deny, false);

    const nonPy = evaluateToolCall({
      name: 'write',
      args: { file_path: path.join(handoverRepo, '_tmp', 'notes.txt') },
      sessionCwd: handoverRepo,
      sessionState: state,
    });
    assert.equal(nonPy.deny, false);

    const fourth = evaluateToolCall({
      name: 'write',
      args: { file_path: path.join(os.tmpdir(), 'p4.py') },
      sessionCwd: handoverRepo,
      sessionState: state,
    });
    assert.equal(fourth.deny, true);
    assert.equal(fourth.rule, 'temp-script-limit');
  });

  it('Rule 4b: defaults nestedTempWorkParents to frozen [] and enforces custom nestedTempWorkParents', () => {
    assert.deepEqual(DEFAULT_CONFIG.nestedTempWorkParents, []);
    assert.equal(Object.isFrozen(DEFAULT_CONFIG.nestedTempWorkParents), true);

    // Use a synthetic repo path outside os.tmpdir() so this test stays deterministic even if the repo is cloned inside /tmp or %TEMP%.
    const syntheticRepo = path.join(path.parse(path.resolve(process.cwd())).root, 'dsh-guard-synthetic-batch-repo');

    // Default empty nestedTempWorkParents does not track _batch_work/<job>/_tmp
    const defaultState = { tempPyPaths: new Set() };
    for (let i = 1; i <= 4; i += 1) {
      const r = evaluateToolCall({
        name: 'write',
        args: { file_path: path.join(syntheticRepo, '_batch_work', `b${i}`, '_tmp', `s${i}.py`) },
        sessionCwd: syntheticRepo,
        sessionState: defaultState,
        gitRootFn: () => null,
      });
      assert.equal(r.deny, false);
    }
    assert.equal(defaultState.tempPyPaths.size, 0);

    // Custom nestedTempWorkParents: ['_batch_work'] tracks nested _tmp and tmp
    const batchState = { tempPyPaths: new Set() };
    const calls = [
      path.join(syntheticRepo, '_tmp', 'top1.py'),
      path.join(syntheticRepo, '_batch_work', 'batch1', '_tmp', 'n1.py'),
      path.join(syntheticRepo, '_batch_work', 'batch2', 'tmp', 'sub', 'n2.py'),
    ];
    for (const filePath of calls) {
      const r = evaluateToolCall({
        name: 'write',
        args: { file_path: filePath },
        sessionCwd: syntheticRepo,
        config: { ...DEFAULT_CONFIG, nestedTempWorkParents: ['_batch_work'] },
        sessionState: batchState,
        gitRootFn: () => null,
      });
      assert.equal(r.deny, false);
    }
    assert.equal(batchState.tempPyPaths.size, 3);

    // Legitimate non-temp nested paths do not consume quota
    for (const legitPath of [
      path.join(syntheticRepo, 'src', 'tmp', 'legit.py'),
      path.join(syntheticRepo, 'tests', '_tmp', 'helper.py'),
      path.join(syntheticRepo, '_batch_work', '_tmp', 'shallow.py'),
      path.join(syntheticRepo, '_batch_work', 'batch1', 'out', 'res.py'),
    ]) {
      const r = evaluateToolCall({
        name: 'write',
        args: { file_path: legitPath },
        sessionCwd: syntheticRepo,
        config: { ...DEFAULT_CONFIG, nestedTempWorkParents: ['_batch_work'] },
        sessionState: batchState,
        gitRootFn: () => null,
      });
      assert.equal(r.deny, false);
    }
    assert.equal(batchState.tempPyPaths.size, 3);

    // 4th distinct nested temp .py is blocked
    const fourth = evaluateToolCall({
      name: 'write',
      args: { file_path: path.join(syntheticRepo, '_batch_work', 'batch3', '_tmp', 'n4.py') },
      sessionCwd: syntheticRepo,
      config: { ...DEFAULT_CONFIG, nestedTempWorkParents: ['_batch_work'] },
      sessionState: batchState,
      gitRootFn: () => null,
    });
    assert.equal(fourth.deny, true);
    assert.equal(fourth.rule, 'temp-script-limit');
  });

  it('extractApplyPatchPaths and normalizeForCompare preserve root paths cleanly', () => {
    const paths = extractApplyPatchPaths(
      '*** Begin Patch\n*** Add File: _tmp/a.py\n+1\n*** Update File: src/b.py\n*** Move to: src/c.py\n*** Delete File: old.py\n*** End Patch',
    );
    assert.deepEqual(paths, [
      { path: '_tmp/a.py', op: 'add' },
      { path: 'src/b.py', op: 'update' },
      { path: 'src/c.py', op: 'move' },
      { path: 'old.py', op: 'delete' },
    ]);

    const root = path.parse(path.resolve(process.cwd())).root;
    const expectedRoot = process.platform === 'win32' ? root.toLowerCase() : root;
    assert.equal(normalizeForCompare(root), expectedRoot);
    assert.equal(normalizeForCompare(path.join(root, 'alpha') + path.sep), normalizeForCompare(path.join(root, 'alpha')));
  });
});
