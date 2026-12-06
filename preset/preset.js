// dsh-omo-slim — declarative agent preset targeting DSH 0.2.0-rc.2.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { hostBaseUrl } from './bridge.js';
import { assertNativePresetRegistry } from '../lib/host-version.js';
import { dcpGuidanceText, resolveDcpConfig } from '../engine/dcp.js';
import { PERSONAS } from './personas.js';
import { mountRoleRows, applyHookGating, hookGatingFor, loadConfig, promptPersonas, promptCandidateDirs } from './config.js';
//
// This module IS the preset. DSH 0.2.0 replaced directory agent presets
// ($DSH_HOME/.agent-presets/<name>) with declarative rows, and a plugin bundle
// patch is the only channel that can introduce one.
//
// Install:   dsh plugin --profile <name> add dsh-omo-slim
// Select:    Settings -> General -> Agent preset, or pin it for every session
//            with the profile patch
//              agent-preset-registry: { config: { default: dsh-omo-slim } }
//
// The composition below is the agent plane: the rows DSH 0.2.0 disables in the
// host plane so each session can mount its own (tools, skills, goals, planning,
// compaction, delegation). The host plane keeps the service registries those
// rows talk to — models, sessions, sandbox, approval, persistence, the subagent
// registry, and the background-job registry.
//
// Row names: bare @deepseek-ai/* names resolve against the installed host, while
// this package's own plugins are addressed as absolute file: URLs built from
// import.meta.url. A relative './x.js' row would NOT work: the registry mounts a
// declaration under the baseUrl of the patch that declared it (the profile or
// package root), so './x.js' would resolve there and never start.
//
// Three details of the data format are load-bearing:
//   * `js("...")` marks a `!!js` expression. The host evaluates the string
//     against the loader context when the child fiber is created, and its
//     evaluator recognizes the `{ __jsExpr }` object this helper returns.
//     Nothing here evaluates the string.
//   * a group row keeps its children in `config` and declares `group: true`.
//   * the row that names this module must mount a plugin (something with
//     `apply`); a module that only default-exports the patch data activates no
//     fiber at all. `apply` below hands the same declaration to the preset
//     registry service, which mounts it in a scope of its own.

/** Absolute file URL of a plugin shipped in this package directory. */
const here = (file) => new URL('./' + file, import.meta.url).href;

/** Mark a string as a loader-evaluated expression (the `!!js` YAML tag). */
const js = (expression) => ({ __jsExpr: expression });

/**
 * One role tool: the compiled omo-slim row mounted through ./roles.js.
 *
 * The compile happens in exactly one place, `mountRoleRows()` in ./config.js,
 * which runs engine `resolveConfig` + `compilePatch` and strips the
 * orchestrator row. This module consumes those rows so `definition.plugins`
 * below is the compilePatch output; importing compilePatch here too would run
 * the engine a second time and let the two results drift.
 */
// Verbatim optional routing section from upstream 0.5.3. Observer ships
// disabled (message attachments cannot be forwarded to subagents yet), so the
// section advertises a role only when the user re-enables it.
const OBSERVER_ADVERTISEMENT = `@observer (subagent_observer)
- Lane: Visual/media analysis isolated from orchestrator context
- Role: Visual analysis specialist for images, screenshots, and diagrams
- Permissions: read-only (glob, grep, read, read_image)
- Stats: Saves main context tokens - Observer processes raw files, returns structured observations
- Capabilities: Interprets images, screenshots, and diagrams via read_image; extracts UI elements, layouts, text, relationships
- **Delegate when:** Need to analyze a multimedia file • Extract information from images
- **Don't delegate when:** Plain text files that read can handle directly • Files that need editing afterward (need literal content from read)
- **Rule of thumb:** Even if your model supports vision, delegate visual analysis to subagent_observer - it isolates large image bytes from your context window, returning only concise structured text.
- **IMPORTANT:** When delegating to subagent_observer, always include the full file path in the prompt so it can read the file. Example: "Analyze the screenshot at /path/to/file.png - describe the UI elements and error messages."`;

const roleRows = mountRoleRows().map((row) => {
  const roleId = row.config.definition.roleId;
  return {
    ...row,
    id: 'tool-subagent-' + roleId,
    name: here('roles.js'),
    ...(roleId === 'observer'
      ? { disabled: true, config: { ...row.config, definition: { ...row.config.definition, advertisement: OBSERVER_ADVERTISEMENT } } }
      : {}),
  };
});

/**
 * Baseline plan-mode section: the 0.5.3 text, byte-identical to the upstream
 * preset. The plan-mode plugin requires a non-empty `section` and ships no
 * default of its own, so this text must come from the composition — and in web
 * mode dsh-web-app disables the host's own row, which leaves ours as the only
 * source. Freezing this copy would pin the host's prose at the moment we copied
 * it (the host already rewrote a sentence of it after 0.1.x), so the mounted
 * definition replaces the section with the host's current text; see
 * hostBasePatch(). This baseline serves hosts whose base patch cannot be read.
 */
const PLAN_SECTION = `You are in plan mode. Stay in plan mode until exit_plan_mode succeeds or the user switches the session mode. Imperative language to implement changes means plan the implementation, not execute it. A user's conversational agreement — including an answer confirming something you asked — approves nothing and does not end plan mode; fold the confirmed decision into the plan and submit it through exit_plan_mode.

Explore first. Use non-mutating reads, searches, static analysis, and checks to ground the plan in the actual repository. Do not edit or write files, change configuration, run formatters or code generation that rewrites tracked files, commit, or otherwise carry out the plan. Prefer existing functions and patterns over new machinery.

The tool catalog stays the same across modes for request-cache stability. These plan-mode rules override any later tool description or guidance that suggests using mutation tools; those tools remain listed to keep the tool catalog unchanged. Do not use todo_write to track this planning phase: it tracks implementation after an approved plan, while the plan itself belongs in exit_plan_mode.

Resolve discoverable facts by inspection. Use ask_user_question only for user-owned choices or material ambiguity that inspection cannot answer. Do not ask the user where code lives or how current behavior works when you can find out.

Make the plan decision-complete: state the goal and success criteria; group implementation changes by subsystem; identify public API, schema, and data-flow changes; cover edge cases, failure modes, tests, acceptance criteria, and explicit assumptions. Keep it concise enough to review but detailed enough that another engineer can implement it without making design decisions.

When ready, call exit_plan_mode with the complete plan markdown, starting with a # title. Make exit_plan_mode the only and final tool call in that assistant response: it presents the plan for approval, and implementation begins only in a later step after approval. Do not paste the final plan as a plain reply or ask "should I proceed?" through prose or ask_user_question. If review rejects it, incorporate the feedback and present again. If the review channel is unavailable or aborted, stay in plan mode and ask the user to switch modes manually; do not proceed with implementation.
`;

// The orchestrator persona is extracted source data like the other seven
// roles (see personas.js), so all eight roles share one source of truth.
const PERSONA = PERSONAS.orchestrator;

const SUFFIX = `On Windows, references to bash/Bash above mean the native pwsh tool; elsewhere they mean bash.`;

/** The agent-plane composition the preset registry mounts for each session. */
export const plugins = [
  {
    id: 'persona',
    name: '@deepseek-ai/dsh-persona',
    config: { prefix: PERSONA, suffix: SUFFIX },
  },
  { id: 'agent-instructions', name: '@deepseek-ai/dsh-agent-instructions', config: { maxBytes: 65536 } },
  // The shell tools differ per platform, and the row the host plane disables is
  // the one that cannot start here, so each is gated by its own platform.
  { id: 'tool-bash', name: '@deepseek-ai/dsh-tool-bash', disabled: js("process.platform === 'win32'") },
  { id: 'tool-pwsh', name: '@deepseek-ai/dsh-tool-pwsh', disabled: js("process.platform !== 'win32'") },
  { id: 'tool-fs', name: '@deepseek-ai/dsh-tool-fs', config: { applyPatch: true } },
  { id: 'tool-fs-search', name: '@deepseek-ai/dsh-tool-fs-search', config: { sampleOverCapGlobResults: false } },
  { id: 'tool-jobs', name: '@deepseek-ai/dsh-tool-jobs' },
  { id: 'tool-goal', name: '@deepseek-ai/dsh-tool-goal' },
  // Plan mode owns a service of its own, so it lives in its own realm.
  {
    id: 'planning',
    name: 'cordis:group',
    group: true,
    isolate: { planMode: true },
    config: [
      { id: 'plan-mode', name: '@deepseek-ai/dsh-plan-mode', config: { section: PLAN_SECTION } },
    ],
  },
  // Compaction rewrites the transcript, so it too needs an isolated realm; the
  // pruner is the tool-result budget every long delegation eventually hits.
  {
    id: 'compaction',
    name: 'cordis:group',
    group: true,
    isolate: { compaction: true, toolResultPruner: true },
    config: [
      { id: 'compaction-basic', name: '@deepseek-ai/dsh-compaction-basic' },
      { id: 'command-compact', name: '@deepseek-ai/dsh-command-compact' },
      {
        id: 'tool-result-pruner',
        name: '@deepseek-ai/dsh-compaction-tool-result-pruner',
        config: { thresholdChars: 8192, headChars: 4096, tailChars: 1024 },
      },
    ],
  },
  // Delegation. The subagent registry and its spawn/fork backends stay in the
  // host plane (they are process singletons with a cross-session query surface),
  // so this preset contributes only the model-facing controls plus one tool per
  // role. Only the upstream specialist tools are exposed; the native host
  // provides lifecycle routing without adding a generic delegation tool.
  {
    id: 'delegation',
    name: 'cordis:group',
    group: true,
    isolate: { workflowEngine: true },
    config: [
      // 0.2.2-rc.2 turned the host base's own row to interrupt:false. The
      // orchestrator contract here (persona + early-close ledger) is written
      // around interrupt_agent, and the package still defaults the tool on, so
      // the preset declares that intent instead of inheriting the stock
      // default-off. audits/host-row-audit lists the divergence.
      { id: 'tool-subagent-control', name: '@deepseek-ai/dsh-tool-subagent-control', config: { interrupt: true } },
      { id: 'tool-subagent-list-agents', name: '@deepseek-ai/dsh-tool-subagent-control/list-agents' },
      ...roleRows,
      // DSH 0.2.1 rejects persona/toolFilter in a role row's config, so the
      // role's persona and tool surface are applied to the child scope here.
      // One listener per composition; identity comes from descriptor.label.
      { id: 'role-composition', name: here('role-composition.js') },
      { id: 'subagent-result', name: here('subagent-result.js') },
      { id: 'subagent-roles', name: here('subagent-roles.js') },
      { id: 'early-close-context', name: here('early-close-context.js') },
      // Behavioral hooks: the phase procedure section and the repeated-call
      // guard. Both are local rows (no host resolution); disabled_hooks can
      // drop them in resolvedDefinition().
      //
      // The loop guard sits after sandbox-strip on purpose: a `tools/post-execute`
      // listener that returns a content decision consumes the cordis waterfall,
      // so the strip note must be allowed to win. The guard's warning is only
      // an extra nudge; its block decision is unaffected.
      { id: 'phase-reminder', name: here('phase-reminder.js') },
      { id: 'sandbox-strip', name: here('sandbox-strip.js') },
      { id: 'tool-loop-guard', name: here('tool-loop-guard.js') },
      // Bounded model-facing tool output (300 lines / 16 KiB). It sits after
      // sandbox-strip and tool-loop-guard on purpose: the first listener that
      // returns a content decision consumes the waterfall, so the safety note
      // and the repeat warning must be allowed to win.
      { id: 'output-retention', name: here('output-retention.js'), config: { maxLines: 300, maxBytes: 16384 } },
      // The cache manager port: prompt-cache TTL bookkeeping per session.
      { id: 'cache-lifecycle', name: here('cache-lifecycle.js'), config: { ttlMs: 300000 } },
      // The provider balance probe: one read-only model-facing tool.
      { id: 'quota-probe', name: here('quota-probe.js') },
      // R3 config-gated hooks: each row is a single confirmed mechanism
      // (pre-execute guard, session/event observer, or goal-fed section) and
      // `disabled_hooks` drops it. Nothing here widens the tool schema.
      { id: 'search-path-guard', name: here('search-path-guard.js') },
      { id: 'absolute-path-rescue', name: here('absolute-path-rescue.js') },
      { id: 'cache-monitor', name: here('cache-monitor.js') },
      { id: 'deepwork-goal', name: here('deepwork-goal.js') },
    ],
  },
  { id: 'role-mcp', name: here('role-mcp.js') },
  // Preset model routes, `variant` and fallback chains.
  { id: 'model-router', name: here('model-router.js') },
  // Dynamic Council Mode section: top-level only, only when >= 2 seat tools and
  // the synthesizer tool are actually mounted. No static council advertisement
  // lives in PERSONA, so a disabled council advertises nothing.
  { id: 'council-mode', name: here('council-mode.js') },
  { id: 'tool-ask-user', name: '@deepseek-ai/dsh-tool-ask-user' },
  { id: 'tool-todo', name: '@deepseek-ai/dsh-tool-todo', config: { allowParallelInProgress: true } },
  // The agent plane owns this row in web mode (dsh-web-app disables the host
  // row), so this config IS the effective value. 0.5.x carried `fetch: false`
  // there too, but the host plane's own fetch:true row won and the value was
  // inert; the declarative port turned that dead declaration into a definition
  // and silently dropped web_fetch (0.6.0-0.6.2). fetch stays true: the host
  // fetcher ships SSRF protection, and its absence pushed librarians back into
  // repeated web_search calls (measured 18 -> 2 per research run on 0.1.x).
  { id: 'tool-web', name: '@deepseek-ai/dsh-tool-web', config: { fetch: true, searchTimeoutMs: 60000 } },
];

export const PRESET_ID = 'dsh-omo-slim';

/** The preset declaration handed to the registry service. */
export const definition = {
  id: PRESET_ID,
  name: 'OMO Slim',
  description:
    'A specialist subagent delegation preset with role-based model, token, and tool settings for architecture, UI/UX, implementation, codebase exploration, and research.',
  order: 10,
  plugins,
};

/** The bundle patch shape this package would use if the row named data. */
export const patch = { insert: [{ id: 'preset-' + PRESET_ID, name: '@deepseek-ai/dsh-agent-preset', config: definition }] };

// ---------------------------------------------------------------- plugin

/**
 * The row plugin. A bundle patch can only name a plugin, so this module
 * exports one: it registers the declaration with the host preset registry,
 * which mounts it in a scope of its own (child `!!js` expressions included).
 */
export const name = 'omds-preset';
export const inject = ['agentPresets', 'loader'];

/**
 * The `section` block scalar of the base patch's own `plan-mode` row.
 *
 * dsh-web-app disables the host's plan-mode row in web mode, so the preset's
 * row is the only source of the section text, and the plugin rejects an empty
 * one. Reading it here keeps the host as the owner of that prose: a host
 * rewrite reaches preset sessions on the next restart instead of waiting for
 * this package to be republished. Only the literal block form the host ships is
 * read; anything else returns undefined and the caller keeps the baseline.
 *
 * @param text - the installed `@deepseek-ai/dsh-base/cordis.patch.yml`.
 * @returns the section text under YAML clip semantics, or undefined.
 */
export function parsePlanSection(text) {
  const lines = text.split('\n');
  const rowAt = lines.findIndex((line) => line.trim() === '- id: plan-mode');
  if (rowAt < 0) return undefined;
  const keyAt = lines.findIndex((line, index) => index > rowAt && /^\s*section: \|\s*$/.test(line));
  if (keyAt < 0) return undefined;
  // Every following line more indented than the key (or blank) belongs to the
  // value; the block ends at the next sibling key.
  const keyIndent = lines[keyAt].search(/\S/);
  const body = [];
  for (let index = keyAt + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (line.trim() !== '' && line.search(/\S/) <= keyIndent) break;
    body.push(line);
  }
  const indents = body.filter((line) => line.trim() !== '').map((line) => line.search(/\S/));
  const indent = indents.length === 0 ? 0 : Math.min(...indents);
  // YAML clip semantics: trailing blank lines go, one final newline stays, so
  // the inherited text is byte-identical to what the host's own loader sees.
  const dedented = body.map((line) => line.slice(indent));
  while (dedented.length > 0 && dedented[dedented.length - 1].trim() === '') dedented.pop();
  return dedented.length === 0 ? undefined : dedented.join('\n') + '\n';
}

/**
 * Row ids the host base patch declares, in any nesting depth.
 *
 * A line scan, not a YAML parse: this module is shipped without a YAML
 * dependency, and the host writes one `- id: <name>` per row. The gate below
 * only needs membership, and an unreadable patch stays fail-open.
 * @param text - the installed `@deepseek-ai/dsh-base/cordis.patch.yml`.
 * @returns the declared row ids.
 */
export function patchRowIds(text) {
  const ids = new Set();
  for (const line of String(text).split('\n')) {
    const match = /^\s*-\s+id:\s*['"]?([A-Za-z0-9._-]+)['"]?\s*$/.exec(line);
    if (match) ids.add(match[1]);
  }
  return ids;
}

/**
 * The installed host base bundle, read once per mount: the plan-mode section
 * this preset inherits and the row ids that decide whether a host-decided row
 * still exists on this build.
 * @param base - host loader base URL (a file URL, possibly inside app.asar).
 * @returns { section, ids }, or undefined when the patch cannot be read.
 */
function hostBasePatch(base) {
  try {
    const text = readFileSync(createRequire(base).resolve('@deepseek-ai/dsh-base/cordis.patch.yml'), 'utf8');
    return { section: parsePlanSection(text), ids: patchRowIds(text) };
  } catch {
    return undefined;
  }
}

/**
 * Rows whose existence the host decides, not this preset.
 *
 * `list_agents` was briefly folded into the `@deepseek-ai/dsh-tool-subagent-control`
 * main entry upstream (rc.3 → rc.4 master window), which removed the
 * `/list-agents` subpath export. Resolving that row used to throw
 * `ERR_PACKAGE_PATH_NOT_EXPORTED` out of `apply()`, so the WHOLE preset entry
 * failed to activate — the user lost six roles to gain one tool (issue #10).
 *
 * Two gates, in this order:
 *   1. the host base patch must still declare `hostRow`. If it does not, the
 *      capability moved upstream and mounting our copy would at best be
 *      redundant and at worst register the same tool twice. Drop it silently.
 *   2. if the row is declared but its package entry will not resolve, skip only
 *      that row and say so once. Any other row keeps failing loudly: a preset
 *      that silently loses `tool-fs` looks healthy and is not.
 *
 * An unreadable base patch keeps the old behaviour (mount the row): a missing
 * read is not evidence that the host dropped the capability.
 */
const HOST_DECIDED_ROWS = new Map([
  ['tool-subagent-list-agents', { hostRow: 'tool-subagent-list-agents', capability: 'the list_agents tool' }],
]);

/** Resolution failures that mean "this host no longer ships that entry". */
const MISSING_ENTRY_CODES = new Set(['ERR_PACKAGE_PATH_NOT_EXPORTED', 'MODULE_NOT_FOUND']);

/** The orchestrator prompt with the omo-slim prompt files applied. */
/**
 * The dcp custom prompts for the orchestrator, when the document carries them.
 * A malformed block is skipped here: the schema already reported it, and the
 * orchestrator must still start.
 * @param {Record<string, unknown>} document - the loaded config document.
 * @returns {string}
 */
function dcpGuidanceFor(document) {
  const block = document?.config?.dcp;
  if (block === undefined || block === null) return '';
  try {
    return dcpGuidanceText(resolveDcpConfig(block));
  } catch {
    return '';
  }
}

function orchestratorPersona(ctx, document) {
  try {
    const presetName = document?.preset ?? loadConfig(ctx).preset;
    const { personas } = promptPersonas({ orchestrator: {} }, presetName, promptCandidateDirs(),
      (warning) => ctx.logger?.warn?.('dsh-omo-slim: %s', warning.message));
    // The host interpolates this section strictly; only the shipped body may use {{model}}.
    const added = personas.orchestrator.replace(PERSONA, '');
    if (added.includes('{{') && personas.orchestrator !== PERSONA) {
      ctx.logger?.warn?.('dsh-omo-slim: the orchestrator prompt file contains {{...}}; using the built-in persona');
      return PERSONA;
    }
    const guidance = dcpGuidanceFor(document);
    return guidance === '' ? personas.orchestrator : personas.orchestrator + '\n\n' + guidance;
  } catch (error) {
    ctx.logger?.warn?.('dsh-omo-slim: orchestrator prompt files skipped: %s', String(error?.message ?? error));
    return PERSONA;
  }
}

function withPersona(rows, prefix) {
  return rows.map((row) => (row.id === 'persona' ? { ...row, config: { ...row.config, prefix } } : row));
}

/** Replace the plan-mode section with the host's own text, when it is readable. */
function withHostPlanSection(rows, section) {
  return rows.map((row) => {
    if (row.id === 'plan-mode') {
      return section === undefined ? row : { ...row, config: { ...row.config, section } };
    }
    if (row.group && Array.isArray(row.config)) return { ...row, config: withHostPlanSection(row.config, section) };
    return row;
  });
}

/**
 * Pin native rows to the host graph, not the external profile directory.
 *
 * A row the host no longer ships is dropped instead of taking the whole entry
 * down with it (see HOST_DECIDED_ROWS): issue #10 was one retired subpath
 * export unmounting all six roles.
 * @param ctx - the row context.
 * @param [document] - a named profile's own configuration document; the gate
 *   must read that profile's `disabled_hooks`, not the active session's.
 */
export function resolvedDefinition(ctx, document) {
  const gated = applyHookGating(plugins, hookGatingFor(ctx, document));
  const base = ctx.loader?.config?.bareModuleBaseUrl ?? hostBaseUrl() ?? ctx.loader?.ctx?.baseUrl;
  if (!base) return { ...definition, plugins: withPersona(gated, orchestratorPersona(ctx, document)) };
  const requireHost = createRequire(base);
  const host = hostBasePatch(base);
  const section = host?.section;
  if (section === undefined) {
    ctx.logger?.warn?.('dsh-omo-slim: the host base patch carries no readable plan-mode section; mounting the preset baseline text');
  }
  const skipped = new Set();
  const resolveRows = (rows) => {
    const out = [];
    for (const row of rows) {
      const decided = HOST_DECIDED_ROWS.get(row.id);
      // Gate 1: the host's own composition no longer declares this row, so the
      // capability now lives somewhere else (a main entry). Nothing to compose.
      if (decided && host !== undefined && !host.ids.has(decided.hostRow)) continue;
      let name = row.name;
      if (name?.startsWith('@deepseek-ai/')) {
        try {
          name = pathToFileURL(requireHost.resolve(name)).href;
        } catch (error) {
          // Gate 2: a host-decided row whose entry vanished between releases.
          // Every other row keeps failing loudly — a preset that silently loses
          // a tool row looks healthy and is not.
          if (!decided || !MISSING_ENTRY_CODES.has(error?.code)) throw error;
          if (!skipped.has(row.id)) {
            skipped.add(row.id);
            ctx.logger?.warn?.('dsh-omo-slim: host row "%s" is unavailable on this DSH build (%s); skipping %s and mounting the rest of the preset',
              row.id, error.code, decided.capability);
          }
          continue;
        }
      }
      out.push({
        ...row,
        ...(name === row.name ? {} : { name }),
        ...(row.group && Array.isArray(row.config) ? { config: resolveRows(row.config) } : {}),
      });
    }
    return out;
  };
  return { ...definition, plugins: withPersona(withHostPlanSection(resolveRows(gated), section), orchestratorPersona(ctx, document)) };
}

/**
 * @param ctx - the row context; its baseUrl is this file directory, so the
 *   registry resolves the relative row names below against this package.
 */
export function apply(ctx) {
  assertNativePresetRegistry(ctx);
  ctx.effect(() => {
    let disposed = false;
    let release;
    const registration = ctx.agentPresets.register(resolvedDefinition(ctx)).then(
      async (unregister) => {
        if (disposed) return await unregister();
        release = unregister;
        ctx.logger.info('dsh-omo-slim: preset "%s" registered (%d plugins)', PRESET_ID, plugins.length);
      },
      (error) => {
        ctx.logger.warn('dsh-omo-slim: preset registration failed: %s', String(error?.message ?? error));
      },
    );
    return async () => {
      disposed = true;
      await registration;
      if (release) {
        const unregister = release;
        release = undefined;
        await unregister();
      }
    };
  });
}
