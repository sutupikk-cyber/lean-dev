/**
 * Read-only Git repository inspection and working-tree snapshot guard.
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CliError, MAX_BUFFER_BYTES } from './codex-bin.mjs';

export function runGit(repo, args, check = false) {
  const res = spawnSync('git', ['--no-optional-locks', '-C', repo, ...args], {
    shell: false,
    maxBuffer: MAX_BUFFER_BYTES,
  });
  if (res.error) throw new CliError(`git failed: ${res.error.message}`, 2, 'startup_error');
  const out = {
    status: res.status ?? -1,
    stdout: Buffer.isBuffer(res.stdout) ? res.stdout : Buffer.from(res.stdout || ''),
    stderr: (res.stderr ? res.stderr.toString('utf8') : '').trim(),
  };
  if (check && out.status !== 0) {
    throw new CliError(`git ${args.join(' ')} failed: ${out.stderr}`, 2, 'startup_error');
  }
  return out;
}

export function isGitRepo(repo) {
  const res = runGit(repo, ['rev-parse', '--is-inside-work-tree']);
  return res.status === 0 && res.stdout.toString('utf8').trim() === 'true';
}

export function snapshotRepo(repo, skipGitRepoCheck) {
  if (!isGitRepo(repo)) {
    if (skipGitRepoCheck) return { skipped: true, hash: null, entries: {} };
    throw new CliError(`Not inside a Git repository: ${repo} (pass --skip-git-repo-check to override).`, 2, 'startup_error');
  }
  const hasher = crypto.createHash('sha256');
  const entries = {};
  const checks = [
    ['status', ['-c', 'core.quotePath=false', 'status', '--porcelain=v1', '-z']],
    ['diff', ['diff', '--no-ext-diff']],
    ['diff_cached', ['diff', '--cached', '--no-ext-diff']],
  ];
  for (const [label, args] of checks) {
    const out = runGit(repo, args, true);
    hasher.update(`${label}:${out.stdout.length}\n`).update(out.stdout);
    entries[label] = crypto.createHash('sha256').update(out.stdout).digest('hex');
  }

  const untracked = runGit(repo, ['-c', 'core.quotePath=false', 'ls-files', '--others', '--exclude-standard', '-z'], true);
  const rels = [...new Set(untracked.stdout.toString('utf8').split('\0').filter(Boolean))].sort();
  hasher.update(`untracked:${rels.length}\n`);

  for (const rel of rels) {
    const full = path.resolve(repo, rel);
    const key = `file:${rel}`;
    try {
      const st = fs.lstatSync(full);
      if (st.isSymbolicLink()) {
        const target = fs.readlinkSync(full);
        hasher.update(`sym:${rel}->${target}\n`);
        entries[key] = `sym:${target}`;
      } else if (st.isFile()) {
        const buf = fs.readFileSync(full);
        const fhash = crypto.createHash('sha256').update(buf).digest('hex');
        hasher.update(`file:${rel}:${buf.length}:${fhash}\n`);
        entries[key] = `file:${buf.length}:${fhash}`;
      } else {
        hasher.update(`other:${rel}\n`);
        entries[key] = 'other';
      }
    } catch {
      hasher.update(`missing:${rel}\n`);
      entries[key] = 'missing';
    }
  }
  return { skipped: false, hash: hasher.digest('hex'), entries };
}

export function diffSnapshots(beforeSnap, afterSnap, limit = 20) {
  if (!beforeSnap || !afterSnap || beforeSnap.skipped || afterSnap.skipped) return [];
  const before = beforeSnap.entries || {};
  const after = afterSnap.entries || {};
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  const changed = [];
  for (const k of keys) {
    if (before[k] !== after[k]) {
      changed.push(k);
      if (changed.length >= limit) break;
    }
  }
  return changed;
}
