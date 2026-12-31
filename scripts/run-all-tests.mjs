#!/usr/bin/env node
/**
 * Unified serial offline test runner for `npm test` and 3-platform CI.
 * Runs modular plugin tests, tooling tests, zero-dependency dsh-runtime-guard tests,
 * and generic public safety checks (without --verify-git-author so community PRs pass).
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

const steps = [
  {
    label: 'plugin & codex-review tests (unit, plan, ops, plugin-contract)',
    cmd: process.execPath,
    args: [
      '--test',
      path.join(REPO_ROOT, 'tests', 'codex-review-unit.test.mjs'),
      path.join(REPO_ROOT, 'tests', 'codex-review-plan.test.mjs'),
      path.join(REPO_ROOT, 'tests', 'codex-review-ops.test.mjs'),
      path.join(REPO_ROOT, 'tests', 'plugin-contract.test.mjs'),
    ],
    cwd: REPO_ROOT,
  },
  {
    label: 'tooling tests (tooling.test.mjs)',
    cmd: process.execPath,
    args: ['--test', path.join(REPO_ROOT, 'tests', 'tooling.test.mjs')],
    cwd: REPO_ROOT,
  },
  {
    label: 'dsh-runtime-guard zero-dependency tests',
    cmd: process.execPath,
    args: [
      '--test',
      path.join(REPO_ROOT, 'packages', 'dsh-runtime-guard', 'tests', 'rules.test.mjs'),
      path.join(REPO_ROOT, 'packages', 'dsh-runtime-guard', 'tests', 'plugin.test.mjs'),
    ],
    cwd: path.join(REPO_ROOT, 'packages', 'dsh-runtime-guard'),
  },
  {
    label: 'generic public safety scan (community-safe, no author lock)',
    cmd: process.execPath,
    args: [path.join(REPO_ROOT, 'scripts', 'check-public-safety.mjs')],
    cwd: REPO_ROOT,
  },
];

for (const step of steps) {
  process.stdout.write(`\n=== [npm test] ${step.label} ===\n`);
  const res = spawnSync(step.cmd, step.args, {
    cwd: step.cwd,
    stdio: 'inherit',
    shell: false,
  });
  if (res.error) {
    process.stderr.write(`[npm test] Failed to launch ${step.label}: ${res.error.message}\n`);
    process.exit(1);
  }
  if ((res.status ?? 1) !== 0) {
    process.stderr.write(`[npm test] FAILED at: ${step.label} (exit ${res.status})\n`);
    process.exit(res.status ?? 1);
  }
}

process.stdout.write('\n=== [npm test] ALL STEPS PASSED ===\n');
