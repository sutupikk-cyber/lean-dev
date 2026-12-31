import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const SAFETY_SCRIPT = path.join(REPO_ROOT, 'scripts', 'check-public-safety.mjs');
const { scanPublicSafety } = await import(pathToFileURL(SAFETY_SCRIPT).href);
const DOCTOR_SCRIPT = path.join(REPO_ROOT, 'scripts', 'doctor.mjs');
const INSTALL_PS1 = path.join(REPO_ROOT, 'scripts', 'install.ps1');
const UNINSTALL_PS1 = path.join(REPO_ROOT, 'scripts', 'uninstall.ps1');

const tempDirs = [];

function makeTempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function initRepoWithAuthor(dir, name, email) {
  const git = (args) => {
    const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', shell: false });
    assert.equal(r.status, 0, `git ${args.join(' ')} failed: ${r.stderr}`);
  };
  git(['init', '-b', 'main']);
  git(['config', 'user.name', name]);
  git(['config', 'user.email', email]);
  fs.writeFileSync(path.join(dir, 'hello.txt'), 'clean content\n', 'utf8');
  git(['add', '.']);
  git(['commit', '-m', 'init']);
}

after(() => {
  for (const dir of tempDirs) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});

describe('lean-dev tooling suite (safety gate, doctor, Windows install/uninstall)', () => {
  it('check-public-safety blocks synthetic home paths, tokens, placeholders, and extra blocklist while allowing placeholders & community authors', () => {
    // 1. Placeholders pass cleanly
    const cleanDir = makeTempDir('ld-safe-clean-');
    initRepoWithAuthor(cleanDir, 'Community Contributor', 'contrib@example.org');
    fs.writeFileSync(
      path.join(cleanDir, 'doc.md'),
      [
        'Win: C:\\Users\\<user>\\project',
        'Win2: C:\\Users\\your-name\\project',
        'Mac: /Users/alice/project',
        'Lin: /home/runner/work',
      ].join('\n'),
      'utf8',
    );
    const cleanRes = spawnSync(process.execPath, [SAFETY_SCRIPT, '--root', cleanDir, '--json'], { encoding: 'utf8' });
    assert.equal(cleanRes.status, 0, cleanRes.stderr);
    const cleanJson = JSON.parse(cleanRes.stdout);
    assert.equal(cleanJson.ok, true);
    assert.equal(cleanJson.findings.length, 0);
    // Default mode does NOT block third-party contributor Git author!
    assert.equal(cleanJson.commits_checked, 0);

    // 2. --verify-git-author rejects mismatched contributor author and accepts matching author
    const badAuthorRes = spawnSync(
      process.execPath,
      [SAFETY_SCRIPT, '--root', cleanDir, '--verify-git-author', 'ExpectedMaintainer', '--json'],
      { encoding: 'utf8' },
    );
    assert.equal(badAuthorRes.status, 1);
    const badAuthorJson = JSON.parse(badAuthorRes.stdout);
    assert.ok(badAuthorJson.findings.some((f) => f.type === 'git-author-mismatch'));

    const goodAuthorRes = spawnSync(
      process.execPath,
      [SAFETY_SCRIPT, '--root', cleanDir, '--verify-git-author', 'Community Contributor', '--verify-git-email', 'contrib@example.org', '--json'],
      { encoding: 'utf8' },
    );
    assert.equal(goodAuthorRes.status, 0, goodAuthorRes.stderr);
    const goodAuthorJson = JSON.parse(goodAuthorRes.stdout);
    assert.equal(goodAuthorJson.commits_checked, 1);

    const badEmailRes = spawnSync(
      process.execPath,
      [SAFETY_SCRIPT, '--root', cleanDir, '--verify-git-email', 'maintainer@example.org', '--json'],
      { encoding: 'utf8' },
    );
    assert.equal(badEmailRes.status, 1);
    assert.ok(JSON.parse(badEmailRes.stdout).findings.some((f) => f.type === 'git-email-mismatch'));

    // 3. Synthetic leaks are dynamically constructed so this test file stays clean
    const dirtyDir = makeTempDir('ld-safe-dirty-');
    const fakeUser = 'synth' + 'person';
    const fakeGh = 'ghp_' + 'A1b2C3d4E5f6G7h8I9j0K1l2';
    const fakePat = 'github_pat_' + '11ABCDEFG_0123456789abcdef';
    const fakeSk = 'sk-' + '1234567890abcdefghij1234';
    const fakeAws = 'AKIA' + '1234567890ABCDEF';
    const fakePk = '-----BEGIN ' + 'RSA PRIVATE KEY-----';
    const fakePgp = '-----BEGIN PGP ' + 'PRIVATE KEY BLOCK-----';
    const fakeBearer = 'Authorization: ' + 'Bearer ' + 'AbCdEf1234567890GhIjKl';
    const fakeCookie = 'Cookie' + ': ' + 'session_id=' + 'supersecretcookieval';
    const fakePlaceholder = 'MODEL_PLACEHOLDER_' + 'M999';
    const winDrivePrefix = 'C:\\' + 'Users\\';
    const winLowerPrefix = 'c:\\' + 'users\\';
    const posixHomePrefix = '/home' + '/';
    fs.writeFileSync(
      path.join(dirtyDir, 'leak.txt'),
      [
        winDrivePrefix + fakeUser + '\\secret.txt',
        winLowerPrefix + '示例' + '用户' + '\\doc.txt',
        posixHomePrefix + fakeUser + '/data',
        fakeGh,
        fakePat,
        fakeSk,
        fakeAws,
        fakePk,
        fakePgp,
        fakeBearer,
        fakeCookie,
        fakePlaceholder,
        'CUSTOM_PRIVATE_TERM',
      ].join('\n'),
      'utf8',
    );
    const utf16Text = winDrivePrefix + fakeUser + '\\utf16.txt\n';
    const utf16Bom = Buffer.concat([Buffer.from([0xFF, 0xFE]), Buffer.from(utf16Text, 'utf16le')]);
    fs.writeFileSync(path.join(dirtyDir, 'utf16-leak.txt'), utf16Bom);

    const blockFile = path.join(makeTempDir('ld-safe-blk-'), 'blocklist.txt');
    fs.writeFileSync(blockFile, '# comment\ncustom_private_term\n', 'utf8');

    const dirtyRes = spawnSync(
      process.execPath,
      [SAFETY_SCRIPT, '--root', dirtyDir, '--extra-blocklist-file', blockFile, '--json'],
      { encoding: 'utf8' },
    );
    assert.equal(dirtyRes.status, 1);
    const dirtyJson = JSON.parse(dirtyRes.stdout);
    const types = new Set(dirtyJson.findings.map((f) => f.type));
    assert.ok(types.has('win-home-path'));
    assert.ok(types.has('posix-home-path'));
    assert.ok(types.has('github-token'));
    assert.ok(types.has('github-fine-grained-pat'));
    assert.ok(types.has('api-key-sk'));
    assert.ok(types.has('aws-access-key'));
    assert.ok(types.has('private-key'));
    assert.ok(types.has('bearer-token'));
    assert.ok(types.has('cookie-header'));
    assert.ok(types.has('model-placeholder'));
    assert.ok(types.has('extra-blocklist'));
    assert.ok(dirtyJson.findings.some((f) => f.file === 'utf16-leak.txt'));
    assert.ok(dirtyJson.findings.filter((f) => f.type === 'win-home-path').length >= 3);

    // 4. --scan-git-history catches historical blob & commit message leaks even after deletion
    const histDir = makeTempDir('ld-safe-hist-');
    initRepoWithAuthor(histDir, 'Maintainer', 'm@example.org');
    fs.writeFileSync(path.join(histDir, 'gone.txt'), `${fakePat}\n`, 'utf8');
    spawnSync('git', ['-C', histDir, 'add', 'gone.txt'], { encoding: 'utf8' });
    spawnSync('git', ['-C', histDir, 'commit', '-m', `add ${fakeGh}`], { encoding: 'utf8' });
    fs.unlinkSync(path.join(histDir, 'gone.txt'));
    spawnSync('git', ['-C', histDir, 'add', '-A'], { encoding: 'utf8' });
    spawnSync('git', ['-C', histDir, 'commit', '-m', 'remove file'], { encoding: 'utf8' });
    const histRes = spawnSync(
      process.execPath,
      [SAFETY_SCRIPT, '--root', histDir, '--scan-git-history', '--json'],
      { encoding: 'utf8' },
    );
    assert.equal(histRes.status, 1);
    const histFindings = JSON.parse(histRes.stdout).findings;
    assert.ok(histFindings.some((f) => f.file.startsWith('.git:blob:') && f.type === 'github-fine-grained-pat'));
    assert.ok(histFindings.some((f) => f.file.startsWith('.git:commit:') && f.type === 'github-token'));

    // 5. git cat-file -t failure is reported as git-history-type-error (never silently skipped as ok: true)
    const fakeTypeFailReport = scanPublicSafety({
      root: cleanDir,
      scanGitHistory: true,
      gitRunner(args) {
        if (args.includes('log')) {
          return { status: 0, stdout: 'deadbeef\x00A\x00a@example.org\x00A\x00a@example.org\x00init\x1e', stderr: '' };
        }
        if (args.includes('rev-list')) {
          return { status: 0, stdout: '1111111111111111111111111111111111111111 hello.txt\n', stderr: '' };
        }
        if (args.includes('-t')) {
          return { status: 128, stdout: '', stderr: 'fatal: simulated corrupt object' };
        }
        return { status: 0, stdout: '', stderr: '' };
      },
    });
    assert.equal(fakeTypeFailReport.ok, false);
    assert.ok(fakeTypeFailReport.findings.some((f) => f.type === 'git-history-type-error'));
  });

  it('doctor.mjs reports --json structure, exits 0 when optional missing, exits 1 when required fails, and detects project plugin', () => {
    const scratch = makeTempDir('ld-doc-');
    const mockCodex = path.join(scratch, 'mock-codex.mjs');
    fs.writeFileSync(
      mockCodex,
      [
        'const args = process.argv.slice(2);',
        "if (args[0] === '--version') { console.log('codex 0.1-mock'); process.exit(0); }",
        "if (args[0] === 'login' && args[1] === 'status') { console.log('Logged in'); process.exit(0); }",
        'process.exit(1);',
      ].join('\n'),
      'utf8',
    );

    const projDir = path.join(scratch, 'sample-proj');
    const projPluginDir = path.join(projDir, '.agents', 'plugins', 'lean-dev');
    fs.mkdirSync(projPluginDir, { recursive: true });
    fs.writeFileSync(path.join(projPluginDir, 'plugin.json'), JSON.stringify({ name: 'lean-dev', version: '4.0.7' }), 'utf8');

    // Keep git directory on PATH while hiding optional tools like orca/dsh
    const okRes = spawnSync(
      process.execPath,
      [DOCTOR_SCRIPT, '--project-dir', projDir, '--json'],
      { env: { ...process.env, CODEX_CLI_EXE: mockCodex }, encoding: 'utf8' },
    );
    assert.equal(okRes.status, 0, okRes.stderr);
    const okJson = JSON.parse(okRes.stdout);
    assert.equal(okJson.ok, true);
    assert.ok(Array.isArray(okJson.required));
    assert.ok(Array.isArray(okJson.optional));
    assert.equal(okJson.plugin?.scope, 'project');
    assert.equal(okJson.plugin?.path, projPluginDir);

    // --redact masks os.homedir() across all fields (including version warnings) and removes raw login_status text
    const leakyMockCodex = path.join(scratch, 'leaky-mock-codex.mjs');
    fs.writeFileSync(
      leakyMockCodex,
      [
        "import os from 'node:os';",
        'const args = process.argv.slice(2);',
        "if (args[0] === '--version') { console.log('codex 0.1-mock warn=' + os.homedir() + '\\\\warn'); process.exit(0); }",
        "if (args[0] === 'login' && args[1] === 'status') { console.log('Logged in from ' + os.homedir() + '\\\\secret-token'); process.exit(0); }",
        'process.exit(1);',
      ].join('\n'),
      'utf8',
    );
    const redRes = spawnSync(
      process.execPath,
      [DOCTOR_SCRIPT, '--project-dir', projDir, '--redact', '--json'],
      { env: { ...process.env, CODEX_CLI_EXE: leakyMockCodex }, encoding: 'utf8' },
    );
    assert.equal(redRes.status, 0, redRes.stderr);
    const redJson = JSON.parse(redRes.stdout);
    const codexItem = redJson.required.find((i) => i.id === 'codex');
    assert.equal(codexItem?.login_status, 'authenticated');
    assert.equal(redRes.stdout.toLowerCase().includes(os.homedir().toLowerCase()), false);
    assert.equal(redRes.stdout.includes('secret-token'), false);
    assert.equal(codexItem?.version.includes('~'), true);

    // Invalid CODEX_CLI_EXE makes required check fail -> exit 1
    const badRes = spawnSync(
      process.execPath,
      [DOCTOR_SCRIPT, '--plugin-dir', projPluginDir, '--json'],
      { env: { ...process.env, CODEX_CLI_EXE: path.join(scratch, 'missing-codex.exe') }, encoding: 'utf8' },
    );
    assert.equal(badRes.status, 1);
    const badJson = JSON.parse(badRes.stdout);
    assert.equal(badJson.ok, false);
    assert.equal(badJson.required.find((i) => i.id === 'codex')?.ok, false);
  });

  if (process.platform === 'win32') {
    it('install.ps1 & uninstall.ps1 handle DryRun, Project scope locator, overwrite guard, -Force backup, and refuse non-lean-dev dir', () => {
      const isoProj = makeTempDir('ld-inst-proj-');
      const installedDir = path.join(isoProj, '.agents', 'plugins', 'lean-dev');

      // 1. DryRun does not create target
      const dryRes = spawnSync(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', INSTALL_PS1, '-Scope', 'Project', '-ProjectDir', isoProj, '-DryRun'],
        { encoding: 'utf8' },
      );
      assert.equal(dryRes.status, 0, dryRes.stderr);
      assert.equal(fs.existsSync(installedDir), false);

      // 2. Real project-scoped install
      const instRes = spawnSync(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', INSTALL_PS1, '-Scope', 'Project', '-ProjectDir', isoProj],
        { encoding: 'utf8' },
      );
      assert.equal(instRes.status, 0, instRes.stderr);
      assert.equal(fs.existsSync(path.join(installedDir, 'plugin.json')), true);
      assert.equal(fs.existsSync(path.join(installedDir, 'rules', 'AGENTS.md')), true);
      assert.equal(fs.existsSync(path.join(installedDir, 'skills', 'lean-dev', 'references', 'stage1-review.md')), true);
      assert.equal(fs.existsSync(path.join(installedDir, 'skills', 'lean-dev', 'scripts', 'codex-review.mjs')), true);
      assert.equal(fs.existsSync(path.join(installedDir, 'skills', 'lean-dev', 'scripts', 'lib', 'codex-bin.mjs')), true);
      assert.match(instRes.stdout, /\.agents\\plugins\\lean-dev\\skills\\lean-dev\\scripts\\codex-review\.mjs/);

      // 3. Project-first locator snippet picks isolated project copy over global install
      const locRes = spawnSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          [
            `Set-Location '${isoProj}'`,
            "$projectCodexReview = Join-Path (Get-Location) '.agents\\plugins\\lean-dev\\skills\\lean-dev\\scripts\\codex-review.mjs'",
            "$globalCodexReview  = Join-Path $env:USERPROFILE '.gemini\\config\\plugins\\lean-dev\\skills\\lean-dev\\scripts\\codex-review.mjs'",
            "$codexReview = if (Test-Path $projectCodexReview) { $projectCodexReview } elseif (Test-Path $globalCodexReview) { $globalCodexReview } else { throw 'missing' }",
            'Write-Output $codexReview',
          ].join('; '),
        ],
        { encoding: 'utf8' },
      );
      assert.equal(locRes.status, 0, locRes.stderr);
      const expectedScript = path.join(installedDir, 'skills', 'lean-dev', 'scripts', 'codex-review.mjs');
      assert.equal(
        fs.realpathSync.native(locRes.stdout.trim()).toLowerCase(),
        fs.realpathSync.native(expectedScript).toLowerCase(),
      );

      // 4. Re-install without -Force refuses silent overwrite
      const noForceRes = spawnSync(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', INSTALL_PS1, '-Scope', 'Project', '-ProjectDir', isoProj],
        { encoding: 'utf8' },
      );
      assert.notEqual(noForceRes.status, 0);

      // 5. Re-install with -Force backs up existing copy and succeeds
      const forceRes = spawnSync(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', INSTALL_PS1, '-Scope', 'Project', '-ProjectDir', isoProj, '-Force'],
        { encoding: 'utf8' },
      );
      assert.equal(forceRes.status, 0, forceRes.stderr);
      const backupRoot = path.join(isoProj, '.agents', 'lean-dev-backups');
      assert.equal(fs.existsSync(backupRoot), true);
      assert.ok(fs.readdirSync(backupRoot).length >= 1);

      // 6. uninstall.ps1 refuses non-lean-dev directory
      const foreignDir = makeTempDir('ld-foreign-');
      fs.writeFileSync(path.join(foreignDir, 'plugin.json'), JSON.stringify({ name: 'other-plugin' }), 'utf8');
      const refuseRes = spawnSync(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', UNINSTALL_PS1, '-TargetDir', foreignDir],
        { encoding: 'utf8' },
      );
      assert.notEqual(refuseRes.status, 0);
      assert.equal(fs.existsSync(foreignDir), true);

      // 6b. install.ps1 -Force and uninstall.ps1 refuse targets containing .git
      const gitTarget = makeTempDir('ld-git-target-');
      fs.writeFileSync(path.join(gitTarget, 'plugin.json'), JSON.stringify({ name: 'lean-dev' }), 'utf8');
      fs.mkdirSync(path.join(gitTarget, '.git'), { recursive: true });
      const forceGitRes = spawnSync(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', INSTALL_PS1, '-TargetDir', gitTarget, '-Force'],
        { encoding: 'utf8' },
      );
      assert.notEqual(forceGitRes.status, 0);
      assert.equal(fs.existsSync(gitTarget), true);
      const uninstGitRes = spawnSync(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', UNINSTALL_PS1, '-TargetDir', gitTarget, '-Remove'],
        { encoding: 'utf8' },
      );
      assert.notEqual(uninstGitRes.status, 0);
      assert.equal(fs.existsSync(gitTarget), true);

      // 6c. uninstall.ps1 -Remove refuses incomplete plugin dir missing core files
      const partialDir = makeTempDir('ld-partial-');
      fs.writeFileSync(path.join(partialDir, 'plugin.json'), JSON.stringify({ name: 'lean-dev' }), 'utf8');
      const partialRes = spawnSync(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', UNINSTALL_PS1, '-TargetDir', partialDir, '-Remove'],
        { encoding: 'utf8' },
      );
      assert.notEqual(partialRes.status, 0);
      assert.equal(fs.existsSync(partialDir), true);

      // 7. uninstall.ps1 safely moves verified plugin directory to timestamped backup
      const uninstRes = spawnSync(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', UNINSTALL_PS1, '-Scope', 'Project', '-ProjectDir', isoProj],
        { encoding: 'utf8' },
      );
      assert.equal(uninstRes.status, 0, uninstRes.stderr);
      assert.equal(fs.existsSync(installedDir), false);
      assert.ok(fs.readdirSync(backupRoot).some((n) => n.includes('-uninstalled-')));
    });
  }
});
