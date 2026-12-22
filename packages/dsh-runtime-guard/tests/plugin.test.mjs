import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { describe, it } from 'node:test';
import { apply, resolveSessionCwd } from '../lib/index.js';

function createMockCtx(workingDirectory = {}) {
  const warnings = [];
  let registeredHook = null;
  let registeredOptions = null;
  const ctx = {
    workingDirectory,
    logger: {
      warn(msg) {
        warnings.push(String(msg));
      },
    },
    on(event, handler, options) {
      if (event === 'tools/pre-execute') {
        registeredHook = handler;
        registeredOptions = options;
      }
    },
  };
  return {
    ctx,
    warnings,
    getHook: () => registeredHook,
    getOptions: () => registeredOptions,
  };
}

describe('dsh-runtime-guard plugin entrypoint (zero-DSH mock unit tests)', () => {
  const baseDir = path.resolve(os.tmpdir(), 'dsh-plugin-mock-cwd');
  const otherDir = path.resolve(os.tmpdir(), '..', 'outside-mock-dir');

  it('resolveSessionCwd follows get(session) -> ensure(agent, signal) -> session.header.cwd -> empty', async () => {
    const session = { header: { cwd: path.join(baseDir, 'header') } };
    const agent = { session };
    const signal = new AbortController().signal;

    // 1. Fast path via workingDirectory.get(session)
    const fast = createMockCtx({
      get(s) {
        assert.equal(s, session);
        return path.join(baseDir, 'fast');
      },
      async ensure() {
        throw new Error('should not be called');
      },
    });
    assert.equal(await resolveSessionCwd(fast.ctx, { agent, signal }), path.join(baseDir, 'fast'));
    assert.equal(fast.warnings.length, 0);

    // 2. Fallback to workingDirectory.ensure(agent, signal) when get throws
    const mid = createMockCtx({
      get() {
        throw new Error('boom-get');
      },
      async ensure(a, sig) {
        assert.equal(a, agent);
        assert.equal(sig, signal);
        return path.join(baseDir, 'ensured');
      },
    });
    assert.equal(await resolveSessionCwd(mid.ctx, { agent, signal }), path.join(baseDir, 'ensured'));
    assert.ok(mid.warnings.some((w) => w.includes('boom-get')));

    // 3. Fallback to session.header.cwd when both get and ensure throw
    const hdr = createMockCtx({
      get() {
        throw new Error('boom-get-2');
      },
      async ensure() {
        throw new Error('boom-ensure-2');
      },
    });
    assert.equal(await resolveSessionCwd(hdr.ctx, { agent, signal }), path.join(baseDir, 'header'));
    assert.ok(hdr.warnings.some((w) => w.includes('boom-get-2')));
    assert.ok(hdr.warnings.some((w) => w.includes('boom-ensure-2')));
    assert.ok(hdr.warnings.some((w) => w.includes('session.header.cwd fallback')));

    // 4. Empty agent returns empty string without throwing
    assert.equal(await resolveSessionCwd(hdr.ctx, {}), '');
  });

  it('registers tools/pre-execute with prepend: true and isolates temp-script quota per session via WeakMap', async () => {
    const mock = createMockCtx({
      get(s) {
        return s.dir;
      },
    });
    apply(mock.ctx, { maxTempPyScriptsPerSession: 2 });
    assert.deepEqual(mock.getOptions(), { prepend: true });
    const hook = mock.getHook();
    assert.equal(typeof hook, 'function');

    const s1 = { dir: path.join(baseDir, 's1') };
    const s2 = { dir: path.join(baseDir, 's2') };
    let nextCalls = 0;
    const next = async () => {
      nextCalls += 1;
      return { kind: 'allow' };
    };

    // Session 1 creates 2 temp scripts -> allowed; 3rd -> denied
    assert.deepEqual(
      await hook({ name: 'write', arguments: { file_path: path.join(s1.dir, '_tmp', 'a.py') }, agent: { session: s1 } }, next),
      { kind: 'allow' },
    );
    assert.deepEqual(
      await hook({ name: 'write', arguments: { file_path: path.join(s1.dir, '_tmp', 'b.py') }, agent: { session: s1 } }, next),
      { kind: 'allow' },
    );
    const s1Third = await hook(
      { name: 'write', arguments: { file_path: path.join(s1.dir, '_tmp', 'c.py') }, agent: { session: s1 } },
      next,
    );
    assert.equal(s1Third.kind, 'deny');
    assert.match(s1Third.reason, /temp-script-limit/);

    // Session 2 has its own isolated quota -> allowed
    assert.deepEqual(
      await hook({ name: 'write', arguments: { file_path: path.join(s2.dir, '_tmp', 'a.py') }, agent: { session: s2 } }, next),
      { kind: 'allow' },
    );
    assert.equal(nextCalls, 3);
  });

  it('respects DSH_RUNTIME_GUARD=0 bypass and config.enabled=false', async () => {
    const mock = createMockCtx({ get: () => baseDir });
    apply(mock.ctx, { enabled: true });
    const hook = mock.getHook();
    const next = async () => ({ kind: 'allow' });

    process.env.DSH_RUNTIME_GUARD = '0';
    try {
      const bypassed = await hook(
        { name: 'write', arguments: { file_path: path.join(otherDir, 'escape.txt') }, agent: { session: {} } },
        next,
      );
      assert.deepEqual(bypassed, { kind: 'allow' });
    } finally {
      delete process.env.DSH_RUNTIME_GUARD;
    }

    const disabledMock = createMockCtx({ get: () => baseDir });
    apply(disabledMock.ctx, { enabled: false });
    const disabledRes = await disabledMock.getHook()(
      { name: 'write', arguments: { file_path: path.join(otherDir, 'escape.txt') }, agent: { session: {} } },
      next,
    );
    assert.deepEqual(disabledRes, { kind: 'allow' });
  });

  it('fails open with warning if unexpected internal error occurs', async () => {
    const mock = createMockCtx({
      get() {
        return baseDir;
      },
    });
    apply(mock.ctx, {
      exemptProjects: [123], // Triggers normalizeForCompare TypeError inside evaluateToolCall
    });
    const res = await mock.getHook()(
      {
        name: 'write',
        arguments: { file_path: path.join(baseDir, 'file.txt') },
        agent: { session: {} },
      },
      async () => ({ kind: 'allow' }),
    );
    assert.deepEqual(res, { kind: 'allow' });
    assert.equal(mock.warnings.length, 0);

    // Force an actual thrown error via a throwing getter on arguments
    const badExec = {
      name: 'write',
      get arguments() {
        throw new Error('simulated args getter error');
      },
      agent: { session: {} },
    };
    const res2 = await mock.getHook()(badExec, async () => ({ kind: 'allow' }));
    assert.deepEqual(res2, { kind: 'allow' });
    assert.ok(mock.warnings.some((w) => w.includes('failed open')));
  });
});
