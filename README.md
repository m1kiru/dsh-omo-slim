# dsh-omo-slim

A specialist subagent delegation preset for DeepSeek Harness (DSH), ported from
[oh-my-opencode-slim](https://github.com/alvinunreal/oh-my-opencode-slim). One
orchestrator delegates to six specialist roles plus a four-seat council;
delegation is background-first, and the whole role surface is driven by JSON
configuration instead of a directory preset.

Version gate: `>=0.2.0-rc.2 <0.3.0-0`. Verified lines are 0.2.0-rc.2,
0.2.1-rc.2/rc.3/rc.5, 0.2.2-rc.1/rc.4 and 0.2.3-alpha.3.

See `CHANGELOG.md` for the release history and `docs/specs/` for the
implementation specs. Package version: 0.1.0.

## What you get

- **One tool per role.** `subagent_explorer`, `subagent_oracle`,
  `subagent_designer`, `subagent_fixer`, `subagent_observer`,
  `subagent_councillor_alpha|beta|gamma|delta` and the synthesis-only
  `subagent_council`. The orchestrator itself has no delegation tool.
- **A bounded tool surface per role.** Read-only roles (`explorer`, `oracle`,
  every councillor) cannot edit, write, run shell or delegate; the engine
  compiles `tools`/`deny` and writes the result into the child scope.
- **Orchestrator discipline.** A phase procedure section
  (plan -> dispatch -> reconcile -> verify), a live running-children ledger, a
  repeated-call guard and a same-session goal pointer.
- **A settings card** in the DSH web UI: roles, thinking effort, temperature,
  tool/MCP selection, orchestrator settings and MCP server definitions.

## Install

1. Remove any previous `oh-my-dsh-slim` install: both packages register a preset
   and a profiles registry under different ids, but their settings cards, RPC
   paths and profile ids would otherwise coexist and confuse the picker.
2. Install this directory:
   - Web UI: **Plugins -> Add plugin**, then point at the local path
     (`/path/to/dsh-omo-slim`).
   - CLI: `dsh plugin --profile <profile> add /path/to/dsh-omo-slim`
3. Restart DSH. The bundle patch and the browser client module are read at boot,
   so the card and the preset appear only after the restart.
4. Select the preset: **Settings -> General -> Agent preset** -> `dsh-omo-slim`,
   or pin it for every session in the profile patch:

   ```yaml
   - id: agent-preset-registry
     config:
       default: dsh-omo-slim
   ```

The bundle patch (`cordis.patch.yml`) mounts three rows: the agent preset
(`dsh-omo-slim/preset`), the profiles registry
(`dsh-omo-slim/profile-registry`) and the settings companion (`dsh-omo-slim`).

## Configuration

The preset reads one JSON/JSONC document. Precedence, highest first:

1. `OH_MY_DSH_SLIM_CONFIG` - explicit path to a JSON/JSONC document.
2. A **named profile** selected in the settings card (`omdsProfiles` service).
3. The profile snapshot `profile.json` under `OH_MY_DSH_SLIM_PROFILE_DIR`
   (default: the package root).
4. The live DSH plugin settings namespace `dsh-omo-slim`.
5. `$DSH_HOME/oh-my-opencode-slim.jsonc`, then `.json`, then the legacy
   `$DSH_HOME/oh-my-dsh-slim.json`.
6. The workspace `.opencode/oh-my-opencode-slim.jsonc`, then `.json`.
7. The package-bundled `config/bundled.jsonc` - the OMO Slim document the
   package ships, resolved relative to the module, never to the current
   directory. The generic `preset/defaults.json` remains the DSH baseline under
   every source.

A live OpenCode config directory (`~/.config/opencode`, `$OPENCODE_CONFIG_DIR`)
is never read.

Prompt files follow the same direction: workspace
`.opencode/oh-my-opencode-slim/`, `$DSH_HOME/oh-my-opencode-slim/`, then the
package's own `prompts/`. A `<role>.md` replaces the built-in persona;
`<role>_append.md` appends to it. Files larger than 64 KiB are ignored with a
warning.

`config/bundled.jsonc` keeps the upstream OpenCode vocabulary, so it is
translated when loaded; upstream-shaped `oh-my-opencode-slim.json[c]` overrides
from DSH_HOME or the workspace use the same translation. The loader never reads
the live OpenCode config directory. `presets.<name>.<role>` entries become the compact role
shape, the first `provider/model` entry (and its `variant`) becomes the route,
and every other key passes through unchanged. Inert OpenCode-only keys
(`fallback`, OpenCode-only tool names) are preserved verbatim, not executed.
The package document may also define custom agents at the top-level `agents` key. A non-empty `agents.<id>` definition outside the fixed roster creates a `subagent_<id>` role tool, with punctuation normalized to underscores (for example, `media-gen` becomes `subagent_media_gen`). The root definition supplies persona and traits; the selected `presets.<name>.<id>` entry supplies the model route, skills and MCPs. A preset entry without a root agent definition is skipped with a warning.

Bundled custom role tools are statically registered with the preset, but their routes and permissions are resolved from the active profile for each request. User-defined custom roles compile into the configuration but become available as mounted tools after the preset registration restarts. Custom agents are runtime-only for now: the settings card does not render them, because the card schema carries the DSH baseline document, not the bundled `agents` block.

The shipped document therefore continues to report four `council.presets` warnings (`reasoning`, `kimi`, `qwen`, `glm`); `media-gen` is now compiled as a custom role rather than reported as an unknown agent.

#### Bundled presets as a base layer

Under every source, the bundled presets (`default`, `opencode-free`) sit beneath
the winning document and merge role by role: a partial entry such as
`explorer: {enabled: true}` keeps the shipped route, `skills` and `mcps`. A
user `provider`/`model` replaces the shipped route including its `variant`; an
explicit `mcps: []` grants nothing. While a bundled preset is selected, the
bundled `agents`, `council` and `disabled_*` blocks apply too. Compact `roles`
entries still replace the preset entry wholesale.

#### MCP grants

MCP servers are normally declared in the DSH profile as `dsh-mcp-client` rows,
and every agent inherits their tools. Under a bundled preset a `tools.guard`
denies a subagent's calls to servers missing from its `mcps` list. The denied
tools are still listed to the model, and the orchestrator is not restricted.
A server in `mcpServers` is mounted per role only when the host does not already
offer it.

The document shape is validated by `engine/schema.js`
(`validateConfig`). It recognises 32 top-level keys:

| Key | Type | Meaning |
| --- | --- | --- |
| `preset` | string | Named role configuration inside `presets`. |
| `presets` | object | Legacy named role configurations (one entry per preset name). |
| `roles` | object | Compact per-role overrides; they replace the selected preset entry. |
| `orchestrator` | object | Orchestrator effort and MCP selection. |
| `mcpServers` | object | MCP connection definitions (`stdio` or `streamable-http`). |
| `agents` | object | Alternate agent map used by the upstream adapter. |
| `disabled_agents` | array | Roles to leave unmounted. Protected roles ignore this. |
| `disabled_mcps` | array | MCP connections no role may use. |
| `disabled_tools` | array | Tools removed from every role surface. |
| `disabled_skills` | array | Skills removed from every role surface. |
| `disabled_hooks` | array | Preset hooks to disable (see the hook matrix). |
| `disabled_commands` | array | Upstream slash commands to leave unmounted. |
| `image_routing` | enum | Where image reads are routed. |
| `council` | object | Council seats and synthesizer activation. |
| `fallback` | object | Model fallback policy (kept for document compatibility). |
| `companion` | object | Companion window settings. |
| `multiplexer` | object | Upstream terminal multiplexer settings. |
| `interview` | object | Upstream interview settings. |
| `backgroundJobs` | object | Upstream background-job settings. |
| `acpAgents` | object | ACP agent definitions. |
| `marketplace` | marketplace | Upstream marketplace settings. |
| `webfetch` | any | Upstream fetch policy passthrough. |
| `dcp` | object | Pruning strategies and custom prompts (see *Pruning*). |
| `tmux` | any | Upstream tmux settings passthrough. |
| `questionTimeoutMs` | number | `ask_user_question` foreground timeout. |
| `tui` | boolean | TUI presentation flag. |
| `compactSidebar` | boolean | Sidebar presentation flag. |
| `sidebar` | boolean | Sidebar visibility flag. |
| `sidebarShowHiddenAgents` | boolean | Sidebar detail flag. |
| `liveConfigRefresh` | boolean | Reload configuration without a restart. |
| `stripOrchestratorModel` | boolean | Omit the orchestrator model route from children. |
| `setDefaultAgent` | boolean | Apply the default agent at session start. |
| `sessionPresetRouting` | boolean | Route new sessions to the selected preset. |
| `autoUpdate` | boolean | Upstream auto-update flag. |

Only the role, council, MCP and hook keys change behaviour in this port; the
rest are accepted so an upstream document loads unchanged. Schema details live
in `engine/schema.js`.

## OpenCode parity

The profile this package was ported from ran a few OpenCode plugins that had
no upstream equivalent in omo-slim. They are ported here as preset rows, and
each one says what it could not carry over.

### Bounded tool output

`output-retention` caps the text a tool result hands to the model at 300 lines
and 16 KiB of UTF-8, the numbers the OpenCode profile used. The cut never
splits a UTF-8 sequence, and the block ends with a notice that says how much
was dropped and asks for a narrower slice instead of the same output again. A
failed result is left untouched: an error message is the one text the model
has to read in full.

DSH ships the same idea as a host primitive
(`@deepseek-ai/dsh-output-retention`); this row reimplements the two caps
locally because the upstream numbers are a profile choice, not a host default.

### Cache lifecycle

The OpenCode side ran a cache manager: per-session TTL buckets and a keepalive
ping so a long session does not pay for a cold prefix. DSH has no prompt-cache
control seam - the provider owns the cache and no request option extends a TTL -
so the keepalive is **not** portable and this port does not fake it. What is
portable is the bookkeeping: `cache-lifecycle` watches the same usage
counters as `cache-monitor` and reports a session whose cache lapsed after the
TTL, which is the moment that session starts paying full price for its prefix
again.

### Pruning

The `dcp` block carries the pruning strategies and the custom prompts:

```jsonc
{
  "dcp": {
    "thresholdRatio": 0.8,
    "dedup": true,
    "purgeErrors": true,
    "maxItems": 10,
    "maxItemChars": 200,
    "protectedTools": ["write", "edit", "apply_patch"],
    "roundInterval": 50,
    "notice": false,
    "language": "en",
    "customPrompts": { "expiry": "Drop stale tool output first." }
  }
}
```

The strategies are host policy, not preset behaviour: they belong to a host row
in the profile patch.

```yaml
- id: compaction-basic
  name: '@deepseek-ai/dsh-compaction-basic'
  config:
    thresholdRatio: 0.8
```

A profile that wants the deterministic DCP backend
(`@aiwayds/dsh-dcp`) uses its knobs instead; the two rows are not combined, and
`dsh-dcp` disables the default LLM summarizer on its own.

The custom prompts are **not** summarizer prompts. The DSH DCP backend is
deterministic and never calls a model, so a prompt cannot steer it. They are
carried into the orchestrator persona as guidance for its own context
handling, and the port says so in the prompt itself.

### Provider balance

`quota-probe` registers one read-only model-facing tool, `quota_status`. It
asks the balance endpoint the row config or the environment names
(`DSH_QUOTA_ENDPOINT` / `CLAUDEHUB_BALANCE_URL`, key from `DSH_QUOTA_API_KEY` /
`CLAUDEHUB_API_KEY`) and reports what is left. The endpoint is configuration,
not a guess: with no endpoint the tool says exactly that, and it never invents a
number or logs a key.

### media-gen

The bundled `media-gen` agent is a custom agent with a closed tool surface:
`read`, `generate_image`, `image_generate_advanced` and `video_generate` are
allowed, everything else is denied. The names are the media tools a profile
may mount, and the prompt tells the agent to use the one that is actually
mounted rather than guessing a name.

### DSH-native packages this port expects

| Need | Package | DSH line |
| --- | --- | --- |
| RTK output compression | `@jayyuen66/dsh-rtk` | `^0.2.3-alpha.3` (the alpha line) |
| Deterministic pruning | `@aiwayds/dsh-dcp` | `>=0.2.0-rc.2` |
| Host compaction policy | `@deepseek-ai/dsh-compaction-basic` | host default threshold `0.8` |
| Retention primitive | `@deepseek-ai/dsh-output-retention` | `0.0.1-rc.5` |

`@deeptrial/dsh-bash-rtk` is the other RTK plugin, and it is a different
thing: it replaces the bash executor and pins the `0.0.1-rc.x` host packages,
so it does not satisfy a peer set on the alpha line. A profile that installs
the host at `@alpha` wants `@jayyuen66/dsh-rtk`; the README of such a profile
has to name the package it actually installs.

## Roles

| Role | Tool | Default | Surface |
| --- | --- | --- | --- |
| `orchestrator` | none | on | Plans, dispatches, reconciles and verifies; has no delegation tool. |
| `explorer` | `subagent_explorer` | on | Read-only codebase search and pattern matching. |
| `oracle` | `subagent_oracle` | on | Read-only architecture, debugging and review advisor. |
| `designer` | `subagent_designer` | on | UI/UX review and implementation; write access. |
| `fixer` | `subagent_fixer` | on | Implementation specialist; write access. |
| `observer` | `subagent_observer` | off | Visual analysis via `read_image`; needs a vision-capable model. |
| `councillor-alpha` | `subagent_councillor_alpha` | off | Read-only council seat (`read`, `glob`, `grep` only). |
| `councillor-beta` | `subagent_councillor_beta` | off | Read-only council seat. |
| `councillor-gamma` | `subagent_councillor_gamma` | off | Read-only council seat. |
| `council` | `subagent_council` | off | Synthesis-only; mounted from two or more active seats. |

Each role accepts `enabled`, `provider`, `model`, `effort`, `temperature`,
`maxTokens`, `tools`, `deny`, `mcps` and `personaAppend`.

## Council

A council is three independent read-only seats plus one synthesis-only agent.
Enable at least two seats (and `council`) in the settings card; the preset then
adds a `Council Mode` system-prompt section that tells the orchestrator when and
how to dispatch. Seats always run in parallel on the same complete question, and
`subagent_council` combines their raw closing messages into the final report.
Seats cannot widen their tool ceiling: anything beyond `read`/`glob`/`grep` is
dropped at compile time with a warning.

## Hook support matrix

Every upstream hook name is accepted by `disabled_hooks`. What a name actually
does on DSH depends on which mechanism this line confirms:

| Hook | Status | Mechanism |
| --- | --- | --- |
| `phase-reminder` | implemented | `systemPrompt.section`, top-level agent only. |
| `tool-loop-guard` | implemented | `tools/pre-execute` deny at the repeat threshold and `tools/post-execute` warning. |
| `search-path-guard` | implemented | `tools/pre-execute` deny when the `glob`/`grep` target resolves to a missing path. |
| `absolute-path-rescue` | degraded | Upstream rewrites `args`. DSH freezes arguments, so the same suffix match turns into a deny-with-correction hint. |
| `cache-monitor` | implemented | `session/event` observer over `assistant/message` `usage.cacheReadTokens`/`cacheWriteTokens`. |
| `deepwork-goal` | implemented | `systemPrompt.section` backed by `ctx.goals.get(agent)`. |
| `apply-patch` | config-level | `applyPatch: true` on the `tool-fs` row; disabling the hook strips that value. |
| `council-inject` | implemented | Silences the Council Mode section while the council role rows stay mounted. |
| `chat-headers` | inert | Upstream stamps an OpenCode/Copilot-specific header; the DSH header contract does not allow it. Warns once: `chat-headers: not supported on this DSH line`. |
| `foreground-fallback` | inert | DSH delegation is background-first and has no foreground/sync argument or retry-time model-switch hook, so there is nothing to match. Warns once: `foreground-fallback: not supported on this DSH line`. |
| `output-retention` | implemented | `tools/post-execute` accept decision: the model-facing text of a tool result is capped at 300 lines / 16 KiB, with a notice that says what was dropped. |
| `cache-lifecycle` | implemented | `session/event` observer over `assistant/message` usage: per-session prompt-cache TTL bookkeeping, reporting a cache that lapsed after the TTL. |
| `quota-probe` | implemented | One read-only model-facing tool `quota_status` against a configured provider balance endpoint. |

Unknown names are kept as no-ops with a single `not implemented in DSH port v1`
warning. Inert names are not silently ignored: the module is honest about having
nothing to disable.

Each hook row, except `apply-patch`, is a separate module in `preset/` with an
exported pure core and a thin `apply(ctx)`. `engine/` stays free of DSH imports
and new dependencies were not added.

## Known limitations

- **No live preset editing.** Changing the role table or a persona requires a
  package update; the settings card edits configuration only.
- **Out of scope for v1:** the upstream multiplexer, interview, marketplace, ACP
  agent surface, background-job UI and TUI. Their document keys exist so an
  upstream file loads, but nothing mounts them.
- **Provider-specific attribution headers are not set.** `chat-headers` stays
  inert by design.
- **Foreground model fallback is absent.** DSH delegation is continuable and
  background-first; `foreground-fallback` documents that difference.
- **`absolute-path-rescue` denies instead of rewriting.** A rescue costs one
  extra model turn, but the logged call history stays truthful.
- **`apply_patch` needs a host whose `dsh-tool-fs` knows the `applyPatch` key.**
  On older lines the key is ignored, not emulated.

## Tests

```sh
node --check preset/*.js engine/*.js client/client.js
node --test 'engine/test/*.test.mjs'
node --test 'preset/test/*.test.mjs'
node --test 'test/*.test.mjs'
node test/client-card.test.mjs
node scripts/t0-validate.mjs
```

With an installed reference host, the row audit runs instead of reporting SKIP:

```sh
DSH_HOST_REFERENCE_DIR=<host node_modules> node scripts/audit-host-rows.mjs
```

## Provenance

- `ninipa/oh-my-dsh-slim` 0.8.10 (MIT, Copyright (c) 2026 oh-my-dsh-slim
  contributors) - the code base this package was transplanted from.
- `alvinunreal/oh-my-opencode-slim` (MIT, Copyright (c) 2025 alvinunreal) - origin
  of the agent persona text and the role design.
- Modifications in this package: Copyright (c) 2026 m1kiru.

See `LICENSE` for the full text and attribution.

## Layout

- `lib/` - host-side companion: version gate, settings form, profiles registry,
  RPC transport.
- `preset/` - the declarative preset, the role plumbing and the hook modules.
- `engine/` - dependency-free config resolution, compile and schema validation.
- `client/` - browser half of the settings card.
- `cordis.patch.yml` - bundle patch naming the three mounted rows.
- `docs/specs/` - the implementation specs for R0-R3.
