import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import { resolveScriptPath } from './fixtures/mock-codex.mjs';

const SCRIPT_PATH = resolveScriptPath();
const PLUGIN_ROOT = path.resolve(path.dirname(SCRIPT_PATH), '..', '..', '..');
const IS_SOURCE_REPO = fs.existsSync(path.join(PLUGIN_ROOT, 'package.json'));
const mod = await import(pathToFileURL(SCRIPT_PATH).href);

const RUNTIME_FILES = [
  'plugin.json',
  'README.md',
  'rules/AGENTS.md',
  'skills/lean-dev/SKILL.md',
  'skills/lean-dev/references/rewrite-architecture.md',
  'skills/lean-dev/references/stage1-review.md',
  'skills/lean-dev/references/orca-handoff.md',
  'skills/lean-dev/references/stage2-verify.md',
  'skills/lean-dev/references/safety-runtime.md',
  'skills/lean-dev/references/dsh-spec.md',
  'skills/lean-dev/references/prompts.md',
  'skills/lean-dev/scripts/codex-review.mjs',
  'skills/lean-dev/scripts/lib/codex-bin.mjs',
  'skills/lean-dev/scripts/lib/git-guard.mjs',
  'skills/lean-dev/scripts/lib/prompt-args.mjs',
  'skills/lean-dev/scripts/lib/jsonl-verdict.mjs',
];

const ALL_REFS = [
  'rewrite-architecture.md',
  'stage1-review.md',
  'orca-handoff.md',
  'stage2-verify.md',
  'safety-runtime.md',
  'dsh-spec.md',
  'prompts.md',
];

const OLD_REF_NAMES = [
  'dsh-runtime-spec.md',
  'runtime-hygiene.md',
  'stage1-review-and-handoff.md',
  'stage2-verification.md',
];

export function estimateTokens(text) {
  let asciiChars = 0;
  let nonAsciiChars = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) <= 0x7f) asciiChars += 1;
    else nonAsciiChars += 1;
  }
  return Math.round(asciiChars / 4 + nonAsciiChars * 1.3);
}

function listFilesByExt(dir, exts) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  const walk = (cur) => {
    for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.isFile() && exts.some((e) => ent.name.toLowerCase().endsWith(e))) out.push(full);
    }
  };
  walk(dir);
  return out.sort();
}

describe('lean-dev v4.0 OSS plugin structure, templates, and <=5000 token self-bootstrap contracts', () => {
  it('enforces 16 runtime files, UTF-8 no-BOM/LF, version sync, and byte/token ceilings', () => {
    for (const rel of RUNTIME_FILES) {
      const full = path.join(PLUGIN_ROOT, rel);
      assert.equal(fs.existsSync(full), true, `Missing runtime file: ${full}`);
      const buf = fs.readFileSync(full);
      assert.equal(buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF, false, `Unexpected UTF-8 BOM in ${rel}`);
      assert.equal(buf.includes(Buffer.from('\r\n')), false, `Unexpected CRLF in ${rel}`);
      const text = buf.toString('utf8');
      const tokens = estimateTokens(text);
      assert.ok(tokens <= 5000, `${rel} exceeds 5,000 token ceiling (got ${tokens})`);
      for (const oldName of OLD_REF_NAMES) {
        assert.equal(text.includes(oldName), false, `Old reference filename ${oldName} leaked into ${rel}`);
      }
      assert.equal(/频率\s*[×x*]\s*严重度/.test(text), false, `Legacy score formula leaked into ${rel}`);
      assert.equal(/(?<![<>])<\s*15\b/.test(text), false, `Legacy < 15 rule leaked into ${rel}`);
      assert.equal(/MODEL_PLACEHOLDER_M\d+/.test(text), false, `Internal model placeholder leaked into ${rel}`);
    }

    const pJsonRaw = fs.readFileSync(path.join(PLUGIN_ROOT, 'plugin.json'), 'utf8');
    const pJson = JSON.parse(pJsonRaw);
    assert.match(pJson.version, /^4\.0\.\d+$/);
    assert.equal(pJson.license, 'MIT');
    assert.ok(pJson.author && pJson.author.name, 'plugin.json missing author');
    assert.match(pJsonRaw, /v4\.0/);
    assert.match(pJsonRaw, /Helium/);
    assert.equal(/Hydrogen/i.test(pJsonRaw), false);

    const readme = fs.readFileSync(path.join(PLUGIN_ROOT, 'README.md'), 'utf8');
    const readmeFirstLine = readme.split(/\r?\n/)[0] || '';
    assert.equal(readmeFirstLine.includes(`v${pJson.version}`), true, `README.md first line must include v${pJson.version}`);
    assert.match(readme, /verified[\s\S]{0,40}Windows|Windows[\s\S]{0,40}verified/i);
    assert.match(readme, /macOS\s*\/\s*Linux/i);
    assert.match(readme, /npx skills add sutupikk-cyber\/lean-dev/);

    assert.ok(fs.readFileSync(path.join(PLUGIN_ROOT, 'rules/AGENTS.md')).length <= 3000, 'rules/AGENTS.md must be <= 3,000 B');
    assert.ok(fs.readFileSync(path.join(PLUGIN_ROOT, 'skills/lean-dev/SKILL.md')).length <= 12000, 'SKILL.md must be <= 12,000 B');

    if (IS_SOURCE_REPO) {
      const pkgJson = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'package.json'), 'utf8'));
      assert.equal(pkgJson.version, pJson.version, 'package.json version must match plugin.json');

      const changelogPath = path.join(PLUGIN_ROOT, 'CHANGELOG.md');
      const changelogBuf = fs.readFileSync(changelogPath);
      assert.equal(changelogBuf[0] === 0xEF && changelogBuf[1] === 0xBB && changelogBuf[2] === 0xBF, false, 'Unexpected BOM in CHANGELOG.md');
      assert.equal(changelogBuf.includes(Buffer.from('\r\n')), false, 'Unexpected CRLF in CHANGELOG.md');
      const changelog = changelogBuf.toString('utf8');
      assert.equal(/MODEL_PLACEHOLDER_M\d+/.test(changelog), false);
      assert.equal(/Hydrogen/i.test(changelog), false);
      for (const ver of ['v3.7.0', 'v3.8.0', 'v3.9.0', 'v3.9.1', 'v3.9.2', `v${pJson.version}`]) {
        assert.equal(changelog.includes(ver), true, `CHANGELOG.md missing ${ver}`);
      }

      const readmeZh = fs.readFileSync(path.join(PLUGIN_ROOT, 'README.zh-CN.md'), 'utf8');
      assert.equal((readmeZh.split(/\r?\n/)[0] || '').includes(`v${pJson.version}`), true, `README.zh-CN.md first line must include v${pJson.version}`);
      assert.match(readmeZh, /仅在 Windows/);
      assert.match(readmeZh, /macOS \/ Linux/);
      assert.match(readmeZh, /npx skills add sutupikk-cyber\/lean-dev/);

      const svgPath = path.join(PLUGIN_ROOT, 'assets/workflow-overview.svg');
      const svgBuf = fs.readFileSync(svgPath);
      assert.equal(svgBuf[0] === 0xEF && svgBuf[1] === 0xBB && svgBuf[2] === 0xBF, false, 'Unexpected BOM in workflow-overview.svg');
      assert.equal(svgBuf.includes(Buffer.from('\r\n')), false, 'Unexpected CRLF in workflow-overview.svg');
      const svgText = svgBuf.toString('utf8').trim();
      assert.equal(svgText.startsWith('<svg') && svgText.endsWith('</svg>'), true, 'workflow-overview.svg must be valid standalone SVG');
      const svgWithoutNs = svgText.replace(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, '');
      assert.equal(/<script\b|<image\b|https?:\/\//i.test(svgWithoutNs), false, 'workflow-overview.svg must stay self-contained without scripts or external URLs');

      const activeFiles = [
        changelogPath,
        path.join(PLUGIN_ROOT, 'CONTRIBUTING.md'),
        path.join(PLUGIN_ROOT, 'README.zh-CN.md'),
        path.join(PLUGIN_ROOT, 'docs/setup-and-commands.md'),
        path.join(PLUGIN_ROOT, 'examples/case-unauthorized-release-blocked.md'),
        path.join(PLUGIN_ROOT, 'examples/case-safety-regression-caught.md'),
        ...listFilesByExt(path.join(PLUGIN_ROOT, 'scripts'), ['.mjs', '.ps1']),
        ...listFilesByExt(path.join(PLUGIN_ROOT, 'tests'), ['.mjs']),
      ];
      for (const full of activeFiles) {
        const rel = path.relative(PLUGIN_ROOT, full).replace(/\\/g, '/');
        const buf = fs.readFileSync(full);
        const allowBom = rel === 'scripts/install.ps1' || rel === 'scripts/uninstall.ps1';
        if (!allowBom) {
          assert.equal(buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF, false, `Unexpected UTF-8 BOM in ${rel}`);
        }
        assert.equal(buf.includes(Buffer.from('\r\n')), false, `Unexpected CRLF in ${rel}`);
        const text = buf.toString('utf8');
        const tokens = estimateTokens(text);
        assert.ok(tokens <= 5000, `${rel} exceeds 5,000 token ceiling (got ${tokens})`);
      }
    }
  });

  it('validates SKILL.md links, orca-handoff.md templates, prompts.md blocks, project-first locator, and PS5.1/model safety', () => {
    const skillDir = path.join(PLUGIN_ROOT, 'skills/lean-dev');
    const refsDir = path.join(skillDir, 'references');
    const skill = fs.readFileSync(path.join(skillDir, 'SKILL.md'), 'utf8');
    const readme = fs.readFileSync(path.join(PLUGIN_ROOT, 'README.md'), 'utf8');
    const agents = fs.readFileSync(path.join(PLUGIN_ROOT, 'rules/AGENTS.md'), 'utf8');
    const prompts = fs.readFileSync(path.join(refsDir, 'prompts.md'), 'utf8');
    const orcaRef = fs.readFileSync(path.join(refsDir, 'orca-handoff.md'), 'utf8');
    const stage1Ref = fs.readFileSync(path.join(refsDir, 'stage1-review.md'), 'utf8');
    const safetyRuntime = fs.readFileSync(path.join(refsDir, 'safety-runtime.md'), 'utf8');

    for (const refName of ALL_REFS) {
      assert.equal(skill.includes(`(references/${refName})`), true, `SKILL.md must link references/${refName}`);
    }
    for (const match of agents.matchAll(/skills\/lean-dev\/references\/[A-Za-z0-9._-]+\.md/g)) {
      assert.equal(fs.existsSync(path.join(PLUGIN_ROOT, match[0])), true, `Broken AGENTS.md ref: ${match[0]}`);
    }
    const mdQueue = [path.join(skillDir, 'SKILL.md')];
    const seen = new Set(mdQueue);
    while (mdQueue.length > 0) {
      const cur = mdQueue.shift();
      const text = fs.readFileSync(cur, 'utf8');
      for (const m of text.matchAll(/\[[^\]]*\]\(([^)#:\s]+\.md)(?:#[^)]*)?\)/g)) {
        const target = path.resolve(path.dirname(cur), m[1]);
        assert.equal(fs.existsSync(target), true, `Broken link ${m[1]} in ${path.relative(PLUGIN_ROOT, cur)}`);
        if (!seen.has(target)) {
          seen.add(target);
          mdQueue.push(target);
        }
      }
    }

    // Project-first global-fallback locator in stage1-review.md and source docs/setup-and-commands.md
    const locatorDocs = [['stage1-review.md', stage1Ref]];
    if (IS_SOURCE_REPO) {
      locatorDocs.push(['docs/setup-and-commands.md', fs.readFileSync(path.join(PLUGIN_ROOT, 'docs/setup-and-commands.md'), 'utf8')]);
    }
    for (const [label, doc] of locatorDocs) {
      const projIdx = doc.indexOf('.agents\\plugins\\lean-dev\\skills\\lean-dev\\scripts\\codex-review.mjs');
      const globIdx = doc.indexOf('.gemini\\config\\plugins\\lean-dev\\skills\\lean-dev\\scripts\\codex-review.mjs');
      assert.ok(projIdx !== -1 && globIdx !== -1 && projIdx < globIdx, `${label} must locate project-level codex-review.mjs before global fallback`);
      assert.match(doc, /CODEX_PLAN_MODEL/);
      assert.match(doc, /CODEX_CLI_EXE/);
    }
    assert.match(stage1Ref, /\.\/\.agents\/plugins\/lean-dev\/skills\/lean-dev\/scripts\/codex-review\.mjs/);

    // Verify local relative links & images in public landing/setup docs exist and never reference gitignored _reviews/
    if (IS_SOURCE_REPO) {
      for (const relDoc of ['README.md', 'README.zh-CN.md', 'docs/setup-and-commands.md']) {
        const docPath = path.join(PLUGIN_ROOT, relDoc);
        const docText = fs.readFileSync(docPath, 'utf8');
        for (const m of docText.matchAll(/!?\[[^\]]*\]\(([^)#:\s]+)(?:#[^)]*)?\)/g)) {
          const href = m[1];
          assert.equal(/(^|\/)_reviews(\/|$)/.test(href), false, `Public doc ${relDoc} must not link gitignored _reviews/: ${href}`);
          const target = path.resolve(path.dirname(docPath), href);
          assert.equal(fs.existsSync(target), true, `Broken relative link ${href} in ${relDoc}`);
        }
      }
    }

    // orca-handoff.md §0 bounds & templates
    const lines = orcaRef.split(/\r?\n/);
    const h0 = lines.findIndex((l) => l.startsWith('## 0.'));
    const h1 = lines.findIndex((l) => l.startsWith('## 1.'));
    assert.ok(h0 !== -1 && h1 !== -1 && h0 < h1, 'orca-handoff.md must place ## 0. before ## 1.');
    const idx0a = lines.findIndex((l) => l.startsWith('# 0a.'));
    const idx0b = lines.findIndex((l) => l.startsWith('# 0b.'));
    assert.ok(idx0a !== -1 && idx0b !== -1 && idx0a < idx0b);
    assert.equal(/--model\b|--effort\b/.test(lines[idx0a + 1] || ''), false);
    assert.ok((lines[idx0b + 1] || '').includes('--model gemini-4-neon-xhigh'));
    assert.equal(/--effort\b/.test(lines[idx0b + 1] || ''), false);
    const idx3a = lines.findIndex((l) => l.startsWith('# 3a.'));
    const idx3b = lines.findIndex((l) => l.startsWith('# 3b.'));
    assert.ok(idx3a !== -1 && idx3b !== -1 && idx3a < idx3b);
    assert.ok((lines[idx3a + 1] || '').includes('--model gemini-pro-orchestrator-neon'));
    assert.equal(/--effort\b/.test(lines[idx3a + 1] || ''), false);
    assert.ok((lines[idx3b + 1] || '').includes('--model gemini-helium --effort high'));

    // prompts.md closed blocks and verdict rules
    for (const key of ['plan', 'review', 'redteam']) {
      const s = prompts.indexOf(`<!-- PROMPT:${key}:START -->`);
      const e = prompts.indexOf(`<!-- PROMPT:${key}:END -->`);
      assert.ok(s !== -1 && e > s, `prompts.md missing valid ${key} block`);
      const block = prompts.slice(s, e);
      assert.equal(block.includes('VERDICT: APPROVE'), true);
      assert.equal(block.includes('VERDICT: REJECT'), true);
    }
    const askStart = prompts.indexOf('<!-- PROMPT:ask:START -->');
    const askEnd = prompts.indexOf('<!-- PROMPT:ask:END -->');
    assert.ok(askStart !== -1 && askEnd > askStart, 'prompts.md missing valid ask block');
    const askBlock = prompts.slice(askStart, askEnd);
    assert.equal(askBlock.includes('VERDICT: APPROVE'), false);
    assert.equal(askBlock.includes('VERDICT: REJECT'), false);

    // Non-Chinese mechanism anchors and slimmed <=3,000 token budget in safety-runtime.md
    assert.equal(safetyRuntime.includes('manage_task(list)'), true);
    assert.equal(safetyRuntime.includes('orchestration'), true);
    assert.equal(safetyRuntime.includes('(orca-handoff.md)'), true);
    assert.ok(estimateTokens(safetyRuntime) <= 3000, `safety-runtime.md exceeds 3,000 tokens (got ${estimateTokens(safetyRuntime)})`);

    // PowerShell code block & model flag safety across all docs
    const docs = [readme, skill, ...ALL_REFS.map((r) => fs.readFileSync(path.join(refsDir, r), 'utf8'))];
    if (IS_SOURCE_REPO) {
      docs.push(
        fs.readFileSync(path.join(PLUGIN_ROOT, 'README.zh-CN.md'), 'utf8'),
        fs.readFileSync(path.join(PLUGIN_ROOT, 'docs/setup-and-commands.md'), 'utf8'),
      );
    }
    for (const doc of docs) {
      for (const block of doc.match(/```powershell[\s\S]*?```/g) || []) {
        assert.equal(/&&|\|\|/.test(block), false, `Found && or || in PowerShell block:\n${block}`);
        for (const line of block.split(/\r?\n/)) {
          assert.equal(line.includes('gemini-4-hydrogen'), false, `Deprecated gemini-4-hydrogen in: ${line}`);
          if (line.includes('--model gemini-pro-orchestrator-neon')) assert.equal(/--effort\b/.test(line), false);
          if (line.includes('--model gemini-4-neon-xhigh')) assert.equal(/--effort\b/.test(line), false);
          assert.equal(/--model\s+gemini-4-neon\b/.test(line) && /--effort\s+xhigh\b/.test(line), false);
          if (line.includes('--model gemini-helium')) assert.equal(line.includes('--effort high'), true);
        }
      }
    }

    assert.equal(mod.getCodexIsolationFlags('win32', {}).includes('windows.sandbox="unelevated"'), true);
  });

  it('validates OSS templates UTF-16 <= 800, LF/no-BOM, keywords & safe filenames', () => {
    if (!IS_SOURCE_REPO) return;
    const templatesDir = path.join(PLUGIN_ROOT, 'templates');
    const entries = fs.readdirSync(templatesDir);
    assert.equal(entries.includes('AGENTS.md'), false, 'templates/ must never contain literal AGENTS.md');
    assert.equal(entries.includes('SKILL.md'), false, 'templates/ must never contain literal SKILL.md');

    const globalTpl = path.join(templatesDir, 'dsh-global-agents.template.md');
    const projTpl = path.join(templatesDir, 'project-agents.template.md');
    for (const filePath of [globalTpl, projTpl]) {
      assert.equal(fs.existsSync(filePath), true, `Missing template: ${filePath}`);
      const buf = fs.readFileSync(filePath);
      assert.equal(buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF, false, `Unexpected BOM in ${filePath}`);
      assert.equal(buf.includes(Buffer.from('\r\n')), false, `Unexpected CRLF in ${filePath}`);
      assert.ok(buf.toString('utf8').length <= 800, `Template exceeds UTF-16 800 chars: ${filePath}`);
    }

    const globalText = fs.readFileSync(globalTpl, 'utf8');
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

    const projText = fs.readFileSync(projTpl, 'utf8');
    for (const kw of ['唯一运行入口', '绕过', 'BUGS.md', 'Skill 索引', '未写入']) {
      assert.equal(projText.includes(kw), true, `Missing required keyword in project template: ${kw}`);
    }
  });
});
