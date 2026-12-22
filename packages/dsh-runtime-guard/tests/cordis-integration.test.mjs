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

const ASAR_MODULES_DIR = process.env.DSH_ASAR_MODULES_DIR;
if (!ASAR_MODULES_DIR) {
  throw new Error(
    'Missing required environment variable DSH_ASAR_MODULES_DIR (run via `npm run test:integration` or set DSH_ASAR_MODULES_DIR to @deepseek-ai modules directory).',
  );
}
const guardEntry = process.env.GUARD_ENTRY
  ? path.resolve(process.env.GUARD_ENTRY)
  : path.join(pkgRoot, 'lib', 'index.js');

const cordisMod = await import(pathToFileURL(path.join(ASAR_MODULES_DIR, 'cordis', 'lib', 'index.js')).href);
const dshToolsMod = await import(pathToFileURL(path.join(ASAR_MODULES_DIR, 'dsh-tools', 'lib', 'index.js')).href);
async function loadNativeRegistryPlugin(modulesDir) {
  const registryPath = path.join(modulesDir, 'dsh-tool-registry-native', 'lib', 'index.js');
  try {
    return await import(pathToFileURL(registryPath).href);
  } catch (err) {
    if (err?.code !== 'ERR_MODULE_NOT_FOUND') {
      throw err;
    }
    const legacyPath = path.join(modulesDir, 'dsh-tool-executor-native', 'lib', 'index.js');
    try {
      return await import(pathToFileURL(legacyPath).href);
    } catch (legacyErr) {
      throw new Error(
        `Failed to load native tool registry plugin from ${registryPath} or ${legacyPath}: ${legacyErr?.message || legacyErr}`,
        { cause: legacyErr },
      );
    }
  }
}

const nativeRegistryPlugin = await loadNativeRegistryPlugin(ASAR_MODULES_DIR);
const runtimeGuardPlugin = await import(pathToFileURL(guardEntry).href);

const { Context, Service } = cordisMod;
const { ToolRuntime, defineTool } = dshToolsMod;
const { resolveSessionCwd } = runtimeGuardPlugin;

assert.equal(typeof Context, 'function', 'Context must be exported from ASAR cordis');
assert.equal(typeof Service, 'function', 'Service must be exported from ASAR cordis');
assert.equal(typeof ToolRuntime, 'function', 'ToolRuntime must be exported from ASAR dsh-tools');
assert.equal(typeof defineTool, 'function', 'defineTool must be exported from ASAR dsh-tools');
assert.equal(
  typeof nativeRegistryPlugin.apply,
  'function',
  'nativeRegistryPlugin.apply must be exported from dsh-tool-registry-native or dsh-tool-executor-native',
);
assert.equal(typeof resolveSessionCwd, 'function', 'resolveSessionCwd must be exported from guard plugin');

function removeDirWritable(targetDir) {
  if (!targetDir || !fs.existsSync(targetDir)) return;
  const walk = (p) => {
    for (const entry of fs.readdirSync(p, { withFileTypes: true })) {
      const full = path.join(p, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else {
        try { fs.chmodSync(full, 0o666); } catch {}
      }
    }
    try { fs.chmodSync(p, 0o777); } catch {}
  };
  walk(targetDir);
  fs.rmSync(targetDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
}

function isInside(targetPath, parentDir) {
  const norm = (p) => {
    const r = path.resolve(p);
    const root = path.parse(r).root;
    const s = r.length > root.length ? r.replace(/[\\/]+$/, '') : r;
    return process.platform === 'win32' ? s.toLowerCase() : s;
  };
  const t = norm(targetPath);
  const p = norm(parentDir);
  if (t === p) return true;
  const sep = p.endsWith(path.sep) ? '' : path.sep;
  return t.startsWith(`${p}${sep}`);
}

class MockSystemPromptService extends Service {
  constructor(ctx) {
    super(ctx, 'systemPrompt');
  }
  section() {
    return () => {};
  }
  tools() {
    return () => {};
  }
}

class StrongContractWorkingDirectoryService extends Service {
  constructor(ctx, dir) {
    super(ctx, 'workingDirectory');
    this.dir = dir;
    this.throwOnGet = false;
    this.throwOnEnsure = false;
    this.getCalls = 0;
    this.ensureCalls = 0;
  }
  get(session) {
    this.getCalls += 1;
    if (typeof session?.snapshotEvents !== 'function') {
      throw new TypeError('workingDirectory.get requires a Session with snapshotEvents()');
    }
    if (this.throwOnGet) {
      throw new Error('simulated workingDirectory.get failure');
    }
    return this.dir;
  }
  async ensure(agent, _signal) {
    this.ensureCalls += 1;
    if (typeof agent?.session?.snapshotEvents !== 'function') {
      throw new TypeError('workingDirectory.ensure requires an Agent owning session.snapshotEvents()');
    }
    if (this.throwOnEnsure) {
      throw new Error('simulated workingDirectory.ensure failure');
    }
    return this.dir;
  }
}

function makeFakeAgent(cwd, id = 's1') {
  const session = {
    id,
    header: { cwd },
    snapshotEvents() {
      return [];
    },
  };
  return {
    id: `agent-${id}`,
    session,
  };
}

describe('dsh-runtime-guard real Cordis integration', () => {
  let sandboxBase;
  let mainRepo;
  let siblingRepo;
  let ctx;
  let wdService;
  let dispatchedCalls = 0;
  const warningLogs = [];

  before(async () => {
    sandboxBase = path.join(pkgRoot, `_test_sandbox_${process.pid}_${crypto.randomBytes(4).toString('hex')}`);
    assert.equal(isInside(sandboxBase, os.tmpdir()), false, 'sandbox must NOT reside inside os.tmpdir()');

    mainRepo = path.join(sandboxBase, 'main-proj');
    siblingRepo = path.join(sandboxBase, 'sibling-proj');
    fs.mkdirSync(mainRepo, { recursive: true });
    fs.mkdirSync(siblingRepo, { recursive: true });
    fs.writeFileSync(path.join(siblingRepo, 'secret.txt'), 'sibling\n', 'utf8');

    execFileSync('git', ['init', '-b', 'main'], { cwd: mainRepo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: mainRepo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: mainRepo, stdio: 'ignore' });
    fs.writeFileSync(path.join(mainRepo, 'PRD.md'), '# PRD\n', 'utf8');
    fs.writeFileSync(path.join(mainRepo, 'BUGS.md'), '# BUGS\n', 'utf8');
    fs.writeFileSync(path.join(mainRepo, 'main.py'), 'print("v1")\n', 'utf8');
    execFileSync('git', ['add', '.'], { cwd: mainRepo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: mainRepo, stdio: 'ignore' });

    ctx = new Context();
    ctx.logger.exporter({
      levels: { default: 3 },
      export(msg) {
        if (msg.type === 'warn') {
          warningLogs.push(msg.args.map((a) => String(a)).join(' '));
        }
      },
    });
    await ctx.plugin(MockSystemPromptService);
    wdService = await ctx.plugin(StrongContractWorkingDirectoryService, mainRepo);
    await ctx.plugin(ToolRuntime);
    await ctx.plugin(nativeRegistryPlugin);
    await ctx.plugin(runtimeGuardPlugin, {
      nestedTempWorkParents: ['_batch_work'],
      guardPwshSyntax: true,
    });

    const okOutput = {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { ok: { type: 'boolean' } },
      },
      render: (_args, val) => [{ type: 'text', text: JSON.stringify(val) }],
    };

    for (const toolName of ['edit', 'write']) {
      ctx.tools.register(
        defineTool({
          name: toolName,
          description: `mock ${toolName}`,
          parameters: { file_path: { type: 'string', required: true } },
          output: okOutput,
          async execute() {
            dispatchedCalls += 1;
            return { ok: true };
          },
        }),
      );
    }
    ctx.tools.register(
      defineTool({
        name: 'pwsh',
        description: 'mock pwsh',
        parameters: { command: { type: 'string', required: true } },
        output: okOutput,
        async execute() {
          dispatchedCalls += 1;
          return { ok: true };
        },
      }),
    );
  });

  after(async () => {
    delete process.env.DSH_RUNTIME_GUARD;
    if (ctx?.fiber) await ctx.fiber.dispose();
    removeDirWritable(sandboxBase);
  });

  async function runTool(callId, name, args, agent, signal) {
    const batch = await ctx.tools.execute({
      calls: [{ id: callId, name, arguments: JSON.stringify(args) }],
      agent,
      signal,
    });
    assert.equal(batch.results.length, 1);
    return batch.results[0].result;
  }

  it('strong-contract mock rejects wrong arg types (agent to get, session to ensure)', async () => {
    const agent = makeFakeAgent(mainRepo, 'contract');
    assert.throws(() => ctx.workingDirectory.get(agent), /Session with snapshotEvents/);
    await assert.rejects(() => ctx.workingDirectory.ensure(agent.session), /Agent owning session\.snapshotEvents/);
  });

  it('blocks tracked source edit, pwsh &&, cross-workspace write, allows BUGS.md and DSH_RUNTIME_GUARD=0', async () => {
    const agent = makeFakeAgent(mainRepo, 'core');
    const ac = new AbortController();
    const beforeDispatches = dispatchedCalls;

    const blockedEdit = await runTool('c1', 'edit', { file_path: path.join(mainRepo, 'main.py') }, agent, ac.signal);
    assert.equal(blockedEdit.isError, true);
    assert.match(blockedEdit.content[0].text, /\[dsh-runtime-guard:source-protect\]/);
    assert.equal(dispatchedCalls, beforeDispatches);

    const blockedPwsh = await runTool('c2', 'pwsh', { command: 'Get-Date && echo ok' }, agent, ac.signal);
    assert.equal(blockedPwsh.isError, true);
    assert.match(blockedPwsh.content[0].text, /\[dsh-runtime-guard:pwsh-chaining\]/);
    assert.equal(dispatchedCalls, beforeDispatches);

    const blockedCross = await runTool('c3', 'write', { file_path: path.join(siblingRepo, 'evil.txt') }, agent, ac.signal);
    assert.equal(blockedCross.isError, true);
    assert.match(blockedCross.content[0].text, /\[dsh-runtime-guard:cross-workspace\]/);
    assert.equal(dispatchedCalls, beforeDispatches);

    const allowedBugs = await runTool('c4', 'write', { file_path: path.join(mainRepo, 'BUGS.md') }, agent, ac.signal);
    assert.equal(allowedBugs.isError, false);
    assert.equal(dispatchedCalls, beforeDispatches + 1);

    process.env.DSH_RUNTIME_GUARD = '0';
    try {
      const bypassed = await runTool('c5', 'edit', { file_path: path.join(mainRepo, 'main.py') }, agent, ac.signal);
      assert.equal(bypassed.isError, false);
      assert.equal(dispatchedCalls, beforeDispatches + 2);
    } finally {
      delete process.env.DSH_RUNTIME_GUARD;
    }
  });

  it('caps combined top-level _tmp and configured _batch_work/<batch>/_tmp scripts while allowing src/tmp/legit.py', async () => {
    const agent = makeFakeAgent(mainRepo, 'temp-cap');
    const ac = new AbortController();
    const beforeDispatches = dispatchedCalls;

    const allowedPaths = [
      path.join(mainRepo, '_tmp', 't1.py'),
      path.join(mainRepo, '_batch_work', 'batch1', '_tmp', 'b1.py'),
      path.join(mainRepo, '_batch_work', 'batch1', '_tmp', 'b2.py'),
      path.join(mainRepo, 'src', 'tmp', 'legit.py'),
    ];
    for (let i = 0; i < allowedPaths.length; i += 1) {
      const res = await runTool(`tmp-ok-${i}`, 'write', { file_path: allowedPaths[i] }, agent, ac.signal);
      assert.equal(res.isError, false, `Expected ${allowedPaths[i]} to pass`);
    }
    assert.equal(dispatchedCalls, beforeDispatches + 4);

    const fourthBlocked = await runTool(
      'tmp-block-4',
      'write',
      { file_path: path.join(mainRepo, '_batch_work', 'batch1', '_tmp', 'b3.py') },
      agent,
      ac.signal,
    );
    assert.equal(fourthBlocked.isError, true);
    assert.match(fourthBlocked.content[0].text, /\[dsh-runtime-guard:temp-script-limit\]/);
    assert.equal(dispatchedCalls, beforeDispatches + 4);
  });

  it('warns and falls through get(session) -> ensure(agent, signal) -> session.header.cwd while preserving cross-workspace guard', async () => {
    const agent = makeFakeAgent(mainRepo, 'fallback');
    const ac = new AbortController();
    const wd = ctx.workingDirectory;

    warningLogs.length = 0;
    wd.throwOnGet = true;
    wd.throwOnEnsure = false;
    const ensureBefore1 = wd.ensureCalls;

    const res1 = await runTool('fb-1', 'write', { file_path: path.join(siblingRepo, 'escape1.txt') }, agent, ac.signal);
    assert.equal(res1.isError, true);
    assert.match(res1.content[0].text, /\[dsh-runtime-guard:cross-workspace\]/);
    assert.equal(wd.ensureCalls, ensureBefore1 + 1);
    assert.ok(warningLogs.some((w) => w.includes('workingDirectory.get(session) failed')));

    warningLogs.length = 0;
    wd.throwOnGet = true;
    wd.throwOnEnsure = true;

    const res2 = await runTool('fb-2', 'write', { file_path: path.join(siblingRepo, 'escape2.txt') }, agent, ac.signal);
    assert.equal(res2.isError, true);
    assert.match(res2.content[0].text, /\[dsh-runtime-guard:cross-workspace\]/);
    assert.ok(warningLogs.some((w) => w.includes('workingDirectory.get(session) failed')));
    assert.ok(warningLogs.some((w) => w.includes('workingDirectory.ensure(agent) failed')));
    assert.ok(warningLogs.some((w) => w.includes('session.header.cwd fallback')));

    wd.throwOnGet = false;
    wd.throwOnEnsure = false;
  });

  it('enforces runtime-guard rules and allows legitimate commands in ACP scoped sub-context', async () => {
    const scopedAgent = { ...makeFakeAgent(mainRepo, 'acp-scoped'), ctx: ctx.extend({ agentScope: 'acp' }) };
    const ac = new AbortController();
    const beforeDispatches = dispatchedCalls;

    const blockedPwsh = await runTool('acp-1', 'pwsh', { command: 'Get-Date && echo ok' }, scopedAgent, ac.signal);
    assert.equal(blockedPwsh.isError, true);
    assert.match(blockedPwsh.content[0].text, /\[dsh-runtime-guard:pwsh-chaining\]/);
    assert.equal(dispatchedCalls, beforeDispatches);

    const blockedCross = await runTool(
      'acp-2',
      'write',
      { file_path: path.join(siblingRepo, 'acp-escape.txt') },
      scopedAgent,
      ac.signal,
    );
    assert.equal(blockedCross.isError, true);
    assert.match(blockedCross.content[0].text, /\[dsh-runtime-guard:cross-workspace\]/);
    assert.equal(dispatchedCalls, beforeDispatches);

    const blockedEdit = await runTool('acp-3', 'edit', { file_path: path.join(mainRepo, 'main.py') }, scopedAgent, ac.signal);
    assert.equal(blockedEdit.isError, true);
    assert.match(blockedEdit.content[0].text, /\[dsh-runtime-guard:source-protect\]/);
    assert.equal(dispatchedCalls, beforeDispatches);

    const allowedCmd = await runTool('acp-4', 'pwsh', { command: 'node --version' }, scopedAgent, ac.signal);
    assert.equal(allowedCmd.isError, false);
    assert.equal(dispatchedCalls, beforeDispatches + 1);

    const allowedBugs = await runTool('acp-5', 'write', { file_path: path.join(mainRepo, 'BUGS.md') }, scopedAgent, ac.signal);
    assert.equal(allowedBugs.isError, false);
    assert.equal(dispatchedCalls, beforeDispatches + 2);
  });
});
