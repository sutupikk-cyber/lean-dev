/**
 * Prompt template rendering, table-driven CLI argument parsing, and platform-aware Codex command assembly.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CliError, getDefaultModel } from './codex-bin.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PROMPTS_PATH = path.resolve(__dirname, '..', '..', 'references', 'prompts.md');

const VALID_EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max', 'ultra']);
const MODE_SPECS = {
  plan: { oneShot: false, defaultMaxRounds: 2, defaultTimeoutSec: 600, inputKind: 'plan' },
  ask: { oneShot: true, defaultMaxRounds: 1, defaultTimeoutSec: 900, inputKind: 'brief' },
  review: { oneShot: true, defaultMaxRounds: 1, defaultTimeoutSec: 900, inputKind: 'draft' },
  redteam: { oneShot: true, defaultMaxRounds: 1, defaultTimeoutSec: 900, inputKind: 'draft' },
};
const INPUT_SPECS = {
  plan: {
    fileFlag: '--plan-file',
    stdinFlag: '--plan-stdin',
    fileKey: 'planFile',
    stdinKey: 'planStdin',
    stdinSource: 'stdin',
    fileSource: 'file',
    defaultSource: 'repo',
    label: 'Plan',
    sectionTitle: '[Plan Under Review — Inline Plan Text]',
  },
  brief: {
    fileFlag: '--brief-file',
    stdinFlag: '--brief-stdin',
    fileKey: 'briefFile',
    stdinKey: 'briefStdin',
    stdinSource: 'brief_stdin',
    fileSource: 'brief_file',
    defaultSource: 'brief',
    label: 'Brief',
    sectionTitle: '[Question Brief, Constraints, Local Paths & External Evidence]',
  },
  draft: {
    fileFlag: '--draft-file',
    stdinFlag: '--draft-stdin',
    fileKey: 'draftFile',
    stdinKey: 'draftStdin',
    stdinSource: 'draft_stdin',
    fileSource: 'draft_file',
    defaultSource: 'draft',
    label: 'Draft',
    sectionTitle: '[Decision Draft, Local Paths & External Evidence]',
  },
};

const VALUE_FLAGS = {
  '--repo': 'repo',
  '--task': 'task',
  '--focus': 'focus',
  '--prompt': 'prompt',
  '--prompt-file': 'promptFile',
  '--plan-file': 'planFile',
  '--draft-file': 'draftFile',
  '--brief-file': 'briefFile',
  '--model': 'model',
  '--effort': 'effort',
  '--resume': 'resume',
};
const BOOL_FLAGS = {
  '--prompt-stdin': 'promptStdin',
  '--plan-stdin': 'planStdin',
  '--draft-stdin': 'draftStdin',
  '--brief-stdin': 'briefStdin',
  '--no-archive': 'noArchive',
  '--skip-git-repo-check': 'skipGitRepoCheck',
  '--full': 'full',
};

export function getCodexIsolationFlags(platform = process.platform, env = process.env) {
  const flags = ['--ignore-user-config', '--ignore-rules'];
  if (platform === 'win32') {
    const rawSandbox = env?.CODEX_WINDOWS_SANDBOX;
    const winSandbox = rawSandbox === undefined || String(rawSandbox).trim() === ''
      ? 'unelevated'
      : String(rawSandbox).trim().toLowerCase();
    if (winSandbox !== 'unelevated' && winSandbox !== 'elevated') {
      throw new CliError(
        `Invalid CODEX_WINDOWS_SANDBOX "${rawSandbox}". Allowed values: unelevated, elevated.`,
        2,
        'startup_error',
      );
    }
    flags.push('-c', `windows.sandbox="${winSandbox}"`, '-c', 'approval_policy="never"');
  }
  flags.push(
    '-c', 'web_search="disabled"',
    '--disable', 'plugins',
    '--disable', 'apps',
    '--disable', 'remote_plugin',
    '--disable', 'shell_snapshot',
    '--disable', 'browser_use',
    '--disable', 'computer_use',
    '--disable', 'skill_search',
    '--disable', 'multi_agent',
  );
  return flags;
}

export const CODEX_ISOLATION_FLAGS = getCodexIsolationFlags(process.platform, {});

function getModeSpec(mode) {
  if (!Object.hasOwn(MODE_SPECS, mode)) {
    throw new CliError(`Invalid mode "${mode}".`, 2, 'startup_error');
  }
  return MODE_SPECS[mode];
}

function readOptionalInput(fileFlag, fileValue, stdinFlag, label, readStdin) {
  let value;
  if (fileValue !== undefined) {
    const resolved = path.resolve(fileValue);
    if (!fs.existsSync(resolved)) {
      throw new CliError(`${fileFlag} not found: ${resolved}`, 2, 'startup_error');
    }
    value = fs.readFileSync(resolved, 'utf8');
  } else if (stdinFlag && readStdin) {
    value = fs.readFileSync(0, 'utf8');
  }
  if (value !== undefined && !value.trim()) {
    throw new CliError(`${label} text is empty.`, 2, 'startup_error');
  }
  return value;
}

export function renderPrompt(opts, basePrompt, promptsPath = PROMPTS_PATH) {
  const mode = opts.mode || 'plan';
  const spec = getModeSpec(mode);
  let body = basePrompt;
  if (body === undefined) {
    if (!fs.existsSync(promptsPath)) {
      throw new CliError(`Prompts file not found: ${promptsPath}`, 2, 'startup_error');
    }
    const raw = fs.readFileSync(promptsPath, 'utf8');
    const startTag = `<!-- PROMPT:${mode}:START -->`;
    const endTag = `<!-- PROMPT:${mode}:END -->`;
    const startIdx = raw.indexOf(startTag);
    const endIdx = raw.indexOf(endTag);
    if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) {
      throw new CliError(`Prompt "${mode}" not found in ${promptsPath}`, 2, 'startup_error');
    }
    body = raw
      .slice(startIdx + startTag.length, endIdx)
      .trim()
      .replace(/^```[^\r\n]*\r?\n([\s\S]*?)\r?\n```$/, '$1')
      .trim();
  }
  body = body.split('<TASK>').join(opts.task);

  const extras = [];
  const maxRounds = opts.maxRounds ?? spec.defaultMaxRounds;
  if (mode === 'ask' && opts.briefText && opts.briefText.trim()) {
    extras.push(`${INPUT_SPECS.brief.sectionTitle}\n${opts.briefText.trim()}`);
  } else if ((mode === 'review' || mode === 'redteam') && opts.draftText && opts.draftText.trim()) {
    extras.push(`${INPUT_SPECS.draft.sectionTitle}\n${opts.draftText.trim()}`);
  } else if (mode === 'plan' && opts.planText && opts.planText.trim()) {
    extras.push(`${INPUT_SPECS.plan.sectionTitle}\n${opts.planText.trim()}`);
  }
  if (mode === 'plan' && opts.resume) {
    const finalNote = opts.round === maxRounds
      ? '\n- FINAL ROUND: Stop at this cap. If a hard blocker remains, keep REJECT and give the planner a verifiable technical remedy. Separate any genuine business decision from permission to extend the review. Leave implementation choices to the planner.'
      : '';
    extras.push(
      `[Re-Review Context — Round ${opts.round}/${maxRounds} Scope Lock]\n`
      + `- Task: ${opts.task}, Round: ${opts.round}/${maxRounds}.\n`
      + '- Verify ONLY prior blockers and NEW regressions caused by this revision under the 4 blocking criteria. Respect the latest user corrections. Accept removal of an optional mechanism if the original requirements still hold.\n'
      + '- For each blocker show the supported trigger, violated requirement, actual impact and why existing safeguards cannot prevent or remedy it in time. Non-Goals, legacy arguments and single-user local-tool workarounds are not waivers for existing behavior, budget, manual work, privacy or external actions.\n'
      + '- Skip new non-blocking or pure formal/wording/line-count issues. Omit non-behavior-changing trivial observations. APPROVE if no hard blocker remains.' + finalNote,
    );
  }
  if (opts.focus) extras.push(`[Scope / Focus]\n${opts.focus.trim()}`);
  return extras.length > 0 ? `${body}\n\n${extras.join('\n\n')}` : body;
}

export function parseArgs(argv, { readStdin = true, mode = 'plan' } = {}) {
  const spec = getModeSpec(mode);
  const inputSpec = INPUT_SPECS[spec.inputKind];
  const opts = {
    mode,
    repo: '',
    task: mode,
    round: 1,
    maxRounds: spec.defaultMaxRounds,
    focus: undefined,
    prompt: undefined,
    promptFile: undefined,
    promptStdin: false,
    planFile: undefined,
    planStdin: false,
    draftFile: undefined,
    draftStdin: false,
    briefFile: undefined,
    briefStdin: false,
    model: getDefaultModel(),
    effort: undefined,
    resume: undefined,
    timeoutSec: spec.defaultTimeoutSec,
    noArchive: spec.oneShot,
    skipGitRepoCheck: false,
    full: spec.oneShot,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 < argv.length) return argv[++i];
      throw new CliError(`Missing value for ${arg}`, 2, 'startup_error');
    };
    if (VALUE_FLAGS[arg]) opts[VALUE_FLAGS[arg]] = next();
    else if (BOOL_FLAGS[arg]) opts[BOOL_FLAGS[arg]] = true;
    else if (arg === '--round' || arg === '--max-rounds' || arg === '--timeout') {
      const n = Number(next());
      const isIntFlag = arg === '--round' || arg === '--max-rounds';
      if (isIntFlag ? (!Number.isInteger(n) || n <= 0) : (!Number.isFinite(n) || n <= 0)) {
        throw new CliError(`Invalid ${arg}: ${n}`, 2, 'startup_error');
      }
      if (arg === '--round') opts.round = n;
      else if (arg === '--max-rounds') opts.maxRounds = n;
      else opts.timeoutSec = n;
    } else {
      throw new CliError(`Unknown argument: ${arg}`, 2, 'startup_error');
    }
  }

  if (!opts.repo) throw new CliError('Missing required --repo <dir>.', 2, 'startup_error');
  opts.repo = path.resolve(opts.repo);
  if (!fs.existsSync(opts.repo) || !fs.statSync(opts.repo).isDirectory()) {
    throw new CliError(`--repo is not a directory: ${opts.repo}`, 2, 'startup_error');
  }

  for (const [kind, other] of Object.entries(INPUT_SPECS)) {
    if (kind === spec.inputKind) continue;
    if (opts[other.fileKey] !== undefined || opts[other.stdinKey]) {
      throw new CliError(
        `${mode} mode does not allow ${other.fileFlag} or ${other.stdinFlag} (use ${inputSpec.fileFlag}/${inputSpec.stdinFlag}).`,
        2,
        'startup_error',
      );
    }
  }

  const promptSourceCount = [
    opts.prompt !== undefined,
    opts.promptFile !== undefined,
    opts.promptStdin,
  ].filter(Boolean).length;
  if (promptSourceCount > 1) {
    throw new CliError('Specify at most one of --prompt, --prompt-file, or --prompt-stdin.', 2, 'startup_error');
  }

  const modeFileSet = opts[inputSpec.fileKey] !== undefined;
  const modeStdinSet = opts[inputSpec.stdinKey];
  if (modeFileSet && modeStdinSet) {
    throw new CliError(`Specify at most one of ${inputSpec.fileFlag} or ${inputSpec.stdinFlag}.`, 2, 'startup_error');
  }
  if ((modeFileSet || modeStdinSet) && promptSourceCount > 0) {
    throw new CliError(
      `Do not combine ${inputSpec.fileFlag}/${inputSpec.stdinFlag} with --prompt/--prompt-file/--prompt-stdin.`,
      2,
      'startup_error',
    );
  }

  if (spec.oneShot) {
    if (opts.resume !== undefined) throw new CliError(`${mode} mode does not allow --resume.`, 2, 'startup_error');
    if (opts.round !== 1 || opts.maxRounds !== 1) {
      throw new CliError(`${mode} mode is strictly single-round (--round 1 --max-rounds 1).`, 2, 'startup_error');
    }
    if (modeFileSet + modeStdinSet + promptSourceCount !== 1) {
      throw new CliError(
        `${mode} mode requires exactly one input source: ${inputSpec.stdinFlag}, ${inputSpec.fileFlag}, --prompt, --prompt-file, or --prompt-stdin.`,
        2,
        'startup_error',
      );
    }
    opts.noArchive = true;
    opts.full = true;
  } else {
    if (opts.maxRounds !== 2 && opts.maxRounds !== 5) {
      throw new CliError(
        `Invalid --max-rounds (${opts.maxRounds}). Allowed values: 2 (default) or 5 (approved escalation).`,
        2,
        'startup_error',
      );
    }
    if (opts.round > opts.maxRounds) {
      throw new CliError(
        `Review round (${opts.round}) exceeds --max-rounds (${opts.maxRounds}); stop and escalate unresolved items to the user.`,
        2,
        'startup_error',
      );
    }
    if (opts.resume !== undefined && !opts.resume.trim()) {
      throw new CliError('--resume <thread_id> must not be empty.', 2, 'startup_error');
    }
  }

  opts.effort = opts.effort || 'high';
  if (!VALID_EFFORTS.has(opts.effort)) throw new CliError(`Invalid --effort "${opts.effort}".`, 2, 'startup_error');

  const customPrompt = opts.prompt !== undefined
    ? (() => {
      if (!opts.prompt.trim()) throw new CliError('Prompt text is empty.', 2, 'startup_error');
      return opts.prompt;
    })()
    : readOptionalInput('--prompt-file', opts.promptFile, opts.promptStdin, 'Prompt', readStdin);
  const planText = readOptionalInput('--plan-file', opts.planFile, opts.planStdin, 'Plan', readStdin);
  const draftText = readOptionalInput('--draft-file', opts.draftFile, opts.draftStdin, 'Draft', readStdin);
  const briefText = readOptionalInput('--brief-file', opts.briefFile, opts.briefStdin, 'Brief', readStdin);
  return { ...opts, customPrompt, planText, draftText, briefText };
}

export function inferPreParseMeta(argv, mode = 'plan') {
  const spec = Object.hasOwn(MODE_SPECS, mode) ? MODE_SPECS[mode] : MODE_SPECS.plan;
  const inputSpec = INPUT_SPECS[spec.inputKind];
  const readFlag = (name) => {
    const idx = argv.indexOf(name);
    return idx !== -1 && idx + 1 < argv.length ? argv[idx + 1] : undefined;
  };
  const roundRaw = Number(readFlag('--round'));
  const maxRoundsRaw = Number(readFlag('--max-rounds'));
  const hasCustom = argv.includes('--prompt') || argv.includes('--prompt-file') || argv.includes('--prompt-stdin');
  const planSource = argv.includes(inputSpec.stdinFlag)
    ? inputSpec.stdinSource
    : (argv.includes(inputSpec.fileFlag)
      ? inputSpec.fileSource
      : (hasCustom ? 'custom_prompt' : inputSpec.defaultSource));
  return {
    mode,
    model: readFlag('--model') || getDefaultModel(),
    effort: readFlag('--effort') || 'high',
    task: readFlag('--task') || mode,
    planSource,
    round: Number.isInteger(roundRaw) && roundRaw > 0 ? roundRaw : 1,
    maxRounds: Number.isInteger(maxRoundsRaw) && maxRoundsRaw > 0 ? maxRoundsRaw : spec.defaultMaxRounds,
    resume: readFlag('--resume') || null,
  };
}

export function resolvePlanSource(opts, fallback) {
  if (!opts) return fallback;
  const spec = Object.hasOwn(MODE_SPECS, opts.mode) ? MODE_SPECS[opts.mode] : MODE_SPECS.plan;
  const inputSpec = INPUT_SPECS[spec.inputKind];
  if (opts[inputSpec.stdinKey]) return inputSpec.stdinSource;
  if (opts[inputSpec.fileKey]) return inputSpec.fileSource;
  if (opts.customPrompt !== undefined) return 'custom_prompt';
  return inputSpec.defaultSource;
}

export function buildCodexArgs(opts, outFile, platform = process.platform, env = process.env) {
  const isolationFlags = getCodexIsolationFlags(platform, env);
  const tail = [
    '-c', `model_reasoning_effort="${opts.effort}"`,
    ...isolationFlags,
    '--json',
    '-o', outFile,
    ...(opts.skipGitRepoCheck ? ['--skip-git-repo-check'] : []),
    '-',
  ];
  return opts.resume
    ? ['exec', 'resume', opts.resume, '-m', opts.model, '-c', 'sandbox_mode="read-only"', ...tail]
    : ['exec', '-m', opts.model, '-s', 'read-only', '-C', opts.repo, ...tail];
}
