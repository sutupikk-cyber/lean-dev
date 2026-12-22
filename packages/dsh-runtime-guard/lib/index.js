import path from 'node:path';
import { DEFAULT_CONFIG, evaluateToolCall } from './rules.js';

export const name = 'runtime-guard';
export const inject = ['tools', 'workingDirectory'];

/**
 * Resolve the effective working directory for an agent scope without throwing.
 * @param {any} ctx
 * @param {any} exec
 * @returns {Promise<string>}
 */
export async function resolveSessionCwd(ctx, exec) {
  const agent = exec?.agent;
  if (!agent) return '';
  const session = agent.session;
  const warn = (msg) => ctx?.logger?.warn?.(msg);

  // 1) Fast path without filesystem I/O: must pass Session, never Agent.
  if (session && typeof ctx?.workingDirectory?.get === 'function') {
    try {
      const current = ctx.workingDirectory.get(session);
      if (typeof current === 'string' && path.isAbsolute(current)) return current;
    } catch (err) {
      warn(`runtime-guard workingDirectory.get(session) failed: ${err?.message || err}`);
    }
  }

  // 2) Service-verified fallback: must pass Agent and optional AbortSignal.
  if (typeof ctx?.workingDirectory?.ensure === 'function') {
    try {
      const ensured = await ctx.workingDirectory.ensure(agent, exec?.signal);
      if (typeof ensured === 'string' && path.isAbsolute(ensured)) return ensured;
    } catch (err) {
      warn(`runtime-guard workingDirectory.ensure(agent) failed: ${err?.message || err}`);
    }
  }

  // 3) Static header fallback: last-resort safeguard with explicit warning.
  const headerCwd = session?.header?.cwd;
  if (typeof headerCwd === 'string' && path.isAbsolute(headerCwd)) {
    warn(`runtime-guard resolved sessionCwd via session.header.cwd fallback: ${headerCwd}`);
    return headerCwd;
  }

  warn('runtime-guard unable to resolve sessionCwd; workspace-relative guards degraded for this call');
  return '';
}

/**
 * Cordis plugin entrypoint registering deterministic pre-execute tool guardrails.
 * Bypass for emergencies: set environment variable `DSH_RUNTIME_GUARD=0`.
 * @param {any} ctx
 * @param {Partial<typeof DEFAULT_CONFIG>} [rawConfig]
 */
export function apply(ctx, rawConfig = {}) {
  const config = { ...DEFAULT_CONFIG, ...rawConfig };
  const stateBySession = new WeakMap();
  const fallbackState = { tempPyPaths: new Set() };

  const getSessionState = (agent) => {
    const key = agent?.session ?? agent;
    if (!key || typeof key !== 'object') return fallbackState;
    let st = stateBySession.get(key);
    if (!st) {
      st = { tempPyPaths: new Set() };
      stateBySession.set(key, st);
    }
    return st;
  };

  ctx.on(
    'tools/pre-execute',
    async (exec, next) => {
      if (process.env.DSH_RUNTIME_GUARD === '0' || config.enabled === false) {
        return next();
      }
      try {
        const sessionCwd = await resolveSessionCwd(ctx, exec);
        const decision = evaluateToolCall({
          name: exec.name,
          args: exec.arguments,
          sessionCwd,
          config,
          sessionState: getSessionState(exec.agent),
        });
        if (decision?.deny) {
          return { kind: 'deny', reason: decision.reason };
        }
      } catch (err) {
        ctx.logger?.warn?.(`runtime-guard check failed open: ${err?.message || err}`);
      }
      return next();
    },
    { prepend: true },
  );
}

export default { name, inject, apply };
