#!/usr/bin/env node
/**
 * Layered public safety & desensitization gate for lean-dev.
 * Default mode (npm test / CI): checks all non-.git/non-node_modules text files for
 * concrete home-directory paths, real secrets/tokens, and internal model placeholders.
 * Does NOT restrict community contributor Git authors.
 *
 * Maintainer pre-release flags (optional, run locally before first public push):
 *   --verify-git-author "<expected_name>"  Verify all commit authors/committers match.
 *   --verify-git-email "<expected_email>"  Verify all commit author/committer emails match.
 *   --scan-git-history                     Scan commit messages and reachable text blobs.
 *   --extra-blocklist-file <path>          Scan with an external private blocklist file.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(__dirname, '..');

const PLACEHOLDER_USERNAMES = new Set([
  'user', 'username', 'your-name', 'yourname', 'your_name', 'you',
  'example', 'runner', 'alice', 'bob', 'public', 'default', 'admin',
  'owner', 'me', 'name', 'demo', 'placeholder', 'foo', 'bar', 'developer',
  'dev', 'guest', 'shared',
]);

const SKIP_DIRS = new Set(['.git', 'node_modules']);

const HOME_PATH_PATTERNS = [
  { label: 'win-home-path', re: /[A-Za-z]:\\{1,2}users\\{1,2}([^\\/\s"'`<>|*?]+)/gi },
  { label: 'win-home-slash-path', re: /[A-Za-z]:\/users\/([^\\/\s"'`<>|*?]+)/gi },
  { label: 'posix-home-path', re: /(?:^|[\s"'`(=,;:/\\])\/(?:users|home)\/([^\\/\s"'`<>|*?]+)/gi },
];

const SECRET_PATTERNS = [
  { label: 'github-token', re: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g },
  { label: 'github-fine-grained-pat', re: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g },
  { label: 'api-key-sk', re: /\bsk-[A-Za-z0-9_-]{20,}\b/g },
  { label: 'aws-access-key', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { label: 'private-key', re: /-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----/g },
  { label: 'bearer-token', re: /\bAuthorization\s*:\s*Bearer\s+[A-Za-z0-9._\-+/=]{20,}\b/gi },
  { label: 'cookie-header', re: /\bCookie\s*:\s*[^;\r\n=]{2,}=[^;\r\n]{8,}/gi },
  { label: 'model-placeholder', re: /\bMODEL_PLACEHOLDER_M\d+\b/g },
];

function parseArgs(argv) {
  const opts = {
    root: DEFAULT_ROOT,
    verifyGitAuthor: '',
    verifyGitEmail: '',
    scanGitHistory: false,
    extraBlocklistFile: '',
    json: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--root' && i + 1 < argv.length) {
      opts.root = path.resolve(argv[++i]);
    } else if (arg === '--verify-git-author' && i + 1 < argv.length) {
      opts.verifyGitAuthor = argv[++i];
    } else if (arg === '--verify-git-email' && i + 1 < argv.length) {
      opts.verifyGitEmail = argv[++i];
    } else if (arg === '--scan-git-history') {
      opts.scanGitHistory = true;
    } else if (arg === '--extra-blocklist-file' && i + 1 < argv.length) {
      opts.extraBlocklistFile = path.resolve(argv[++i]);
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '-h' || arg === '--help') {
      process.stdout.write(
        'Usage: node scripts/check-public-safety.mjs [--root <dir>] [--verify-git-author <name>] [--verify-git-email <email>] [--scan-git-history] [--extra-blocklist-file <path>] [--json]\n',
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

function collectFiles(rootDir) {
  const results = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (SKIP_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        results.push(full);
      }
    }
  }
  walk(rootDir);
  return results.sort();
}

function decodeTextBuffer(buf) {
  if (buf.length >= 2 && buf[0] === 0xFF && buf[1] === 0xFE) {
    return buf.subarray(2).toString('utf16le');
  }
  if (buf.length >= 2 && buf[0] === 0xFE && buf[1] === 0xFF) {
    const body = buf.subarray(2);
    const swapped = Buffer.allocUnsafe(body.length - (body.length % 2));
    for (let i = 0; i + 1 < body.length; i += 2) {
      swapped[i] = body[i + 1];
      swapped[i + 1] = body[i];
    }
    return swapped.toString('utf16le');
  }
  const sampleLen = Math.min(buf.length, 8192);
  for (let i = 0; i < sampleLen; i += 1) {
    if (buf[i] === 0) return null;
  }
  return buf.toString('utf8');
}

function scanTextContent(text, relLabel, blocklistLower, findings) {
  const lines = text.split(/\r?\n/);
  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    const lineNo = idx + 1;

    for (const pat of HOME_PATH_PATTERNS) {
      pat.re.lastIndex = 0;
      let match;
      while ((match = pat.re.exec(line)) !== null) {
        const user = (match[1] || '').toLowerCase();
        if (!user || PLACEHOLDER_USERNAMES.has(user)) continue;
        // Ignore URLs containing /Users/ such as https://api.github.com/users/foo
        const prefixSlice = line.slice(Math.max(0, match.index - 20), match.index + 1);
        if (pat.label === 'posix-home-path' && /https?:\/\//i.test(prefixSlice)) continue;
        findings.push({
          type: pat.label,
          file: relLabel,
          line: lineNo,
          detail: 'concrete home path segment detected (redacted)',
        });
      }
    }

    for (const pat of SECRET_PATTERNS) {
      pat.re.lastIndex = 0;
      if (pat.re.test(line)) {
        findings.push({
          type: pat.label,
          file: relLabel,
          line: lineNo,
          detail: `matched sensitive pattern: ${pat.label}`,
        });
      }
    }

    if (blocklistLower.length > 0) {
      const lineLower = line.toLowerCase();
      for (const item of blocklistLower) {
        if (lineLower.includes(item.lower)) {
          findings.push({
            type: 'extra-blocklist',
            file: relLabel,
            line: lineNo,
            detail: 'matched external blocklist entry (redacted)',
          });
        }
      }
    }
  }
}

function loadBlocklist(filePath) {
  if (!filePath) return [];
  if (!fs.existsSync(filePath)) {
    throw new Error(`Extra blocklist file not found: ${filePath}`);
  }
  return fs.readFileSync(filePath, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
}

export function scanPublicSafety({
  root = DEFAULT_ROOT,
  verifyGitAuthor = '',
  verifyGitEmail = '',
  scanGitHistory = false,
  extraBlocklistFile = '',
  gitRunner = (args, opts = {}) => spawnSync('git', args, { shell: false, ...opts }),
} = {}) {
  const resolvedRoot = path.resolve(root);
  if (!fs.existsSync(resolvedRoot) || !fs.statSync(resolvedRoot).isDirectory()) {
    throw new Error(`Scan root is not a directory: ${resolvedRoot}`);
  }
  const blocklist = loadBlocklist(extraBlocklistFile);
  const blocklistLower = blocklist.map((term) => ({ raw: term, lower: term.toLowerCase() }));

  const findings = [];
  const files = collectFiles(resolvedRoot);
  let scannedFiles = 0;

  for (const fullPath of files) {
    const rel = path.relative(resolvedRoot, fullPath).split(path.sep).join('/');
    let buf;
    try {
      buf = fs.readFileSync(fullPath);
    } catch (err) {
      findings.push({
        type: 'file-read-error',
        file: rel,
        line: 0,
        detail: `failed to read file: ${err instanceof Error ? err.message : String(err)}`,
      });
      continue;
    }
    const text = decodeTextBuffer(buf);
    if (text === null) continue;
    scannedFiles += 1;
    scanTextContent(text, rel, blocklistLower, findings);
  }

  let commitsChecked = 0;
  let historyBlobsScanned = 0;
  if (verifyGitAuthor || verifyGitEmail || scanGitHistory) {
    const gitRes = gitRunner(
      ['--no-optional-locks', '-C', resolvedRoot, 'log', '--all', '--format=%H%x00%an%x00%ae%x00%cn%x00%ce%x00%B%x1e'],
      { encoding: 'utf8' },
    );
    if (gitRes.error || gitRes.status !== 0) {
      findings.push({
        type: 'git-author-check-error',
        file: '.git',
        line: 0,
        detail: `failed to inspect git log: ${(gitRes.stderr || gitRes.error?.message || '').trim()}`,
      });
    } else {
      const records = (gitRes.stdout || '').split('\x1e').map((r) => r.replace(/^\r?\n/, '')).filter(Boolean);
      for (const rec of records) {
        const [sha, an, ae, cn, ce, body] = rec.split('\0');
        if (!sha) continue;
        commitsChecked += 1;
        if (verifyGitAuthor && (an !== verifyGitAuthor || cn !== verifyGitAuthor)) {
          findings.push({
            type: 'git-author-mismatch',
            file: '.git',
            line: 0,
            detail: `commit ${sha.slice(0, 8)} author="${an}" committer="${cn}" expected="${verifyGitAuthor}"`,
          });
        }
        if (verifyGitEmail && (ae !== verifyGitEmail || ce !== verifyGitEmail)) {
          findings.push({
            type: 'git-email-mismatch',
            file: '.git',
            line: 0,
            detail: `commit ${sha.slice(0, 8)} author_email="${ae}" committer_email="${ce}" expected="${verifyGitEmail}"`,
          });
        }
        if (blocklistLower.length > 0) {
          const mailText = `${ae || ''} ${ce || ''}`.toLowerCase();
          for (const item of blocklistLower) {
            if (mailText.includes(item.lower)) {
              findings.push({
                type: 'git-email-blocklist',
                file: '.git',
                line: 0,
                detail: `commit ${sha.slice(0, 8)} email matched external blocklist entry (redacted)`,
              });
            }
          }
        }
        if (scanGitHistory && body) {
          scanTextContent(body, `.git:commit:${sha.slice(0, 8)}`, blocklistLower, findings);
        }
      }
    }
  }

  if (scanGitHistory) {
    const revRes = gitRunner(['--no-optional-locks', '-C', resolvedRoot, 'rev-list', '--all', '--objects'], {
      encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
    });
    if (revRes.error || revRes.status !== 0) {
      findings.push({
        type: 'git-history-check-error',
        file: '.git',
        line: 0,
        detail: `failed to list git objects: ${(revRes.stderr || revRes.error?.message || '').trim()}`,
      });
    } else {
      const seenOids = new Set();
      for (const line of (revRes.stdout || '').split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const spaceIdx = trimmed.indexOf(' ');
        const oid = spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx);
        const objPath = spaceIdx === -1 ? oid.slice(0, 8) : trimmed.slice(spaceIdx + 1);
        if (!oid || seenOids.has(oid)) continue;
        seenOids.add(oid);
        const typeRes = gitRunner(['--no-optional-locks', '-C', resolvedRoot, 'cat-file', '-t', oid], {
          encoding: 'utf8',
        });
        if (typeRes.error || typeRes.status !== 0) {
          findings.push({
            type: 'git-history-type-error',
            file: `.git:obj:${oid.slice(0, 8)}:${objPath}`,
            line: 0,
            detail: `failed to inspect git object type: ${(typeRes.stderr || typeRes.error?.message || `exit ${typeRes.status}`).trim()}`,
          });
          continue;
        }
        if ((typeRes.stdout || '').trim() !== 'blob') continue;
        const blobRes = gitRunner(['--no-optional-locks', '-C', resolvedRoot, 'cat-file', '-p', oid], {
          maxBuffer: 64 * 1024 * 1024,
        });
        if (blobRes.error || blobRes.status !== 0) {
          findings.push({
            type: 'git-history-read-error',
            file: `.git:blob:${oid.slice(0, 8)}:${objPath}`,
            line: 0,
            detail: `failed to read git blob: ${(blobRes.stderr?.toString('utf8') || blobRes.error?.message || '').trim()}`,
          });
          continue;
        }
        const blobBuf = Buffer.isBuffer(blobRes.stdout) ? blobRes.stdout : Buffer.from(blobRes.stdout || '');
        const blobText = decodeTextBuffer(blobBuf);
        if (blobText === null) continue;
        historyBlobsScanned += 1;
        scanTextContent(blobText, `.git:blob:${oid.slice(0, 8)}:${objPath}`, blocklistLower, findings);
      }
    }
  }

  return {
    ok: findings.length === 0,
    root: resolvedRoot,
    scanned_files: scannedFiles,
    commits_checked: commitsChecked,
    history_blobs_scanned: historyBlobsScanned,
    findings,
  };
}

function isMainModule() {
  if (!process.argv[1]) return false;
  const selfPath = fileURLToPath(import.meta.url);
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(selfPath);
  } catch {
    return path.resolve(process.argv[1]) === selfPath;
  }
}

if (isMainModule()) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    const report = scanPublicSafety(opts);
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    } else if (report.ok) {
      process.stdout.write(
        `[check-public-safety] PASS: ${report.scanned_files} files scanned` +
        `${(opts.verifyGitAuthor || opts.verifyGitEmail || opts.scanGitHistory) ? `, ${report.commits_checked} commits verified` : ''}` +
        `${opts.scanGitHistory ? `, ${report.history_blobs_scanned} history blobs scanned` : ''}` +
        `${opts.verifyGitAuthor ? ` (author=${opts.verifyGitAuthor})` : ''}` +
        `${opts.verifyGitEmail ? ` (email=${opts.verifyGitEmail})` : ''}, 0 hits.\n`,
      );
    } else {
      process.stderr.write(`[check-public-safety] FAIL: ${report.findings.length} finding(s) in ${report.scanned_files} files:\n`);
      for (const f of report.findings) {
        process.stderr.write(`  - [${f.type}] ${f.file}${f.line ? `:${f.line}` : ''}: ${f.detail}\n`);
      }
    }
    process.exit(report.ok ? 0 : 1);
  } catch (err) {
    process.stderr.write(`[check-public-safety] ERROR: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  }
}
