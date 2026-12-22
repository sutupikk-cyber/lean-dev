import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, '..');
const requireIntegration = process.env.REQUIRE_DSH_INTEGRATION === '1';

const guardEntry = process.env.GUARD_ENTRY || path.join(pkgRoot, 'lib', 'index.js');
const integrationTestPath = path.join(__dirname, 'cordis-integration.test.mjs');

function forwardOutput(res) {
  if (res.stdout) process.stdout.write(res.stdout);
  if (res.stderr) process.stderr.write(res.stderr);
}

function getNpmGlobalRoot() {
  try {
    const cmd = process.platform === 'win32' ? (process.env.ComSpec || 'cmd.exe') : 'npm';
    const args = process.platform === 'win32' ? ['/d', '/s', '/c', 'npm root -g'] : ['root', '-g'];
    const res = spawnSync(cmd, args, { encoding: 'utf8', shell: false });
    if (!res.error && res.status === 0) {
      return (res.stdout || '').trim();
    }
  } catch { /* Ignore probe failures. */ }
  return '';
}

function detectDesktopTarget() {
  const candidates = [];
  if (process.env.DSH_EXE || process.env.DSH_ASAR_MODULES_DIR) {
    candidates.push({
      exe: process.env.DSH_EXE || '',
      modulesDir: process.env.DSH_ASAR_MODULES_DIR || '',
      source: 'env',
    });
  }
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    const base = path.join(process.env.LOCALAPPDATA, 'Programs', 'DeepSeek Harness');
    candidates.push({
      exe: path.join(base, 'DeepSeek Harness.exe'),
      modulesDir: path.join(base, 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai'),
      source: 'LOCALAPPDATA',
    });
  } else if (process.platform === 'darwin') {
    const base = '/Applications/DeepSeek Harness.app/Contents';
    candidates.push({
      exe: path.join(base, 'MacOS', 'DeepSeek Harness'),
      modulesDir: path.join(base, 'Resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai'),
      source: 'Applications',
    });
  }
  for (const c of candidates) {
    if (c.exe && c.modulesDir && fs.existsSync(c.exe)) {
      return c;
    }
  }
  return null;
}

function detectNpmTarget() {
  const dirs = [];
  if (process.env.DSH_NPM_MODULES_DIR) {
    dirs.push(process.env.DSH_NPM_MODULES_DIR);
  }
  if (process.platform === 'win32' && process.env.APPDATA) {
    dirs.push(path.join(process.env.APPDATA, 'npm', 'node_modules', '@deepseek-ai', 'dsh', 'node_modules', '@deepseek-ai'));
  }
  const npmRoot = getNpmGlobalRoot();
  if (npmRoot) {
    dirs.push(path.join(npmRoot, '@deepseek-ai', 'dsh', 'node_modules', '@deepseek-ai'));
  }
  const home = os.homedir();
  dirs.push(path.join(home, '.local', 'lib', 'node_modules', '@deepseek-ai', 'dsh', 'node_modules', '@deepseek-ai'));

  for (const dir of dirs) {
    if (dir && fs.existsSync(dir)) return dir;
  }
  return null;
}

const desktopTarget = detectDesktopTarget();
const npmModulesDir = detectNpmTarget();

let ran = 0;
let skipped = 0;
let failed = 0;

if (!desktopTarget) {
  const msg = '[run-integration] Desktop ASAR target not found (set DSH_EXE and DSH_ASAR_MODULES_DIR to override).\n';
  if (requireIntegration) {
    process.stderr.write(`${msg}[run-integration] FAIL: REQUIRE_DSH_INTEGRATION=1 requires Desktop ASAR target.\n`);
    failed += 1;
  } else {
    process.stdout.write(`[run-integration] SKIP: ${msg.trim()}\n`);
    skipped += 1;
  }
} else {
  process.stdout.write(`[run-integration] Running Cordis ASAR integration tests via ${desktopTarget.exe} (${desktopTarget.source})\n`);
  const intRes = spawnSync(desktopTarget.exe, [integrationTestPath], {
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      DSH_ASAR_MODULES_DIR: desktopTarget.modulesDir,
      GUARD_ENTRY: guardEntry,
    },
    stdio: 'pipe',
    encoding: 'utf8',
  });
  forwardOutput(intRes);
  if (intRes.error || (intRes.status ?? 1) !== 0) {
    if (intRes.error) process.stderr.write(`[run-integration] Desktop ASAR spawn error: ${intRes.error.message}\n`);
    failed += 1;
  } else {
    ran += 1;
  }
}

if (!npmModulesDir) {
  const msg = '[run-integration] Global npm @deepseek-ai/dsh target not found (set DSH_NPM_MODULES_DIR to override).\n';
  if (requireIntegration) {
    process.stderr.write(`${msg}[run-integration] FAIL: REQUIRE_DSH_INTEGRATION=1 requires global npm DSH target.\n`);
    failed += 1;
  } else {
    process.stdout.write(`[run-integration] SKIP: ${msg.trim()}\n`);
    skipped += 1;
  }
} else {
  process.stdout.write(`[run-integration] Running Cordis global npm integration tests via ${process.execPath} (${npmModulesDir})\n`);
  const npmRes = spawnSync(process.execPath, ['--test', integrationTestPath], {
    env: {
      ...process.env,
      DSH_ASAR_MODULES_DIR: npmModulesDir,
      GUARD_ENTRY: guardEntry,
    },
    stdio: 'pipe',
    encoding: 'utf8',
  });
  forwardOutput(npmRes);
  if (npmRes.error || (npmRes.status ?? 1) !== 0) {
    if (npmRes.error) process.stderr.write(`[run-integration] Global npm spawn error: ${npmRes.error.message}\n`);
    failed += 1;
  } else {
    ran += 1;
  }
}

process.stdout.write(`[run-integration] Summary: ran=${ran}, skipped=${skipped}, failed=${failed}\n`);
if (failed > 0) {
  process.exit(1);
}
process.exit(0);
