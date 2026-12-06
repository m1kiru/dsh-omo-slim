# Changelog

## Unreleased

### OpenCode parity (R11)

- `output-retention`: the model-facing text of a tool result is capped at 300
  lines / 16 KiB, with a notice that says what was dropped. UTF-8 sequences are
  never split; failed results are left untouched.
- `cache-lifecycle`: per-session prompt-cache TTL bookkeeping. The keepalive
  ping of the OpenCode cache manager is not portable to DSH, and the port says
  so instead of faking it.
- `dcp` block: the pruning strategies resolve into host policy rows
  (`compaction-basic` or `dsh-dcp`), and the custom prompts become orchestrator
  guidance. The deterministic DSH backend never calls a model, so the prompts
  do not steer the pruner, and the port says so in the prompt itself.
- `quota-probe`: one read-only model-facing tool `quota_status` that reads the
  provider balance from a configured endpoint.
- The bundled `media-gen` agent may now call `generate_image` next to
  `image_generate_advanced` and `video_generate`, and its prompt tells it to
  use the media tool that is actually mounted.


### Settings that now take effect (R10)

- Orchestrator prompt files (`orchestrator_append.md`) are applied to the main agent.
- Preset model route and `variant` (as reasoning effort) apply to the orchestrator and roles through `agent.model.select()`.
- Model chains and the root `fallback` block (`maxRetries`, `retryDelayMs`): on request failure the retried request moves down the chain (`preset/model-router.js`).
- Council: seat models from `council.presets` and the synthesizer model from `agents.council`. A fourth seat `councillor-delta` (`subagent_councillor_delta`) was added so the four upstream seats fit.
- `skills` per role are enforced on the `skill` tool; `mcps` now also covers the orchestrator (default `["*", "!context7"]`) and denied MCP tools are hidden from the model, not only blocked; `disabled_mcps` is honoured.
- `agents.<id>.permission` (for example media-gen) is enforced as a tool guard. The orchestrator ships with opencode-config permissions: no edit/write/apply_patch, no bash/pwsh; `agents.orchestrator.permission` replaces them.
- Subagents no longer see MCP servers they were not granted (breaking-change check against upstream 3.0.9: none affects the translated keys; removed upstream keys such as `fallback.timeoutMs` are ignored).


### Fixed
- A partial role entry in the user document no longer discards the shipped
  route, `mcps` and `skills` of the `default` / `opencode-free` presets. Custom
  agents, council and `disabled_*` blocks of the bundle apply under them.
- Empty `tools` / `deny` / `mcps` lists filled in by the host settings schema are
  no longer treated as user values (runtime and settings card).
- The settings card shows the shipped routes and MCP grants, and an untouched
  bundled preset writes nothing.
- `deepwork-goal` no longer reads `ctx.goals` without injecting it.
- Role MCP names are no longer dropped because the document declares no
  connection for them.
- Council seat entries no longer produce "no agent definition" warnings.

### Changed
- Under a bundled preset, a subagent can call only the MCP servers in its
  `mcps` list (`tools.guard`). The orchestrator is not restricted.
- A server the host already offers is inherited instead of being mounted a
  second time for the role.

## 0.1.0

Initial DSH port and v1 documentation, consolidating the R0-R3 implementation.

- **R0: compatibility spike.** Established the DSH package/bundle shape, preset
  registry entry, host-version gate and a local install-validation path for the
  0.2.3 prerelease line.
- **R1: preset and role port.** Added the dependency-free configuration engine,
  schema validation and role compiler; mounted the orchestrator and specialist
  subagent roles with bounded permissions; added the settings card, profile
  configuration and MCP wiring; retained upstream persona and role text with
  host-specific adaptation.
- **R2: behavioral hooks.** Added the phase-reminder system-prompt section, the
  repeated-tool-call guard through DSH pre/post execution interception, and
  `disabled_hooks` routing for mounted hook rows and the Council Mode section.
- **R3: remaining hooks.** Added search-path denial, absolute-path rescue as a
  correction denial (no argument rewriting), cache monitoring from session
  usage events, a dynamic same-session goal section, and DSH-native
  `apply_patch` configuration. Kept OpenCode-specific chat headers and
  foreground retry fallback explicitly inert with warn-once explanations.
- Rewrote the README for installation, configuration, roles, council behavior,
  hook support and limitations. Kept package version `0.1.0` and the existing
  license unchanged.

- **R7a: self-contained upstream config and prompts.** Added the active
  `config/bundled.jsonc` plus orchestrator, explorer, designer and council prompt
  appends to the package. The bundled upstream-shaped document is translated to
  DSH role routes at load time; inert keys remain unchanged. Live
  `~/.config/opencode` config and prompt files are no longer read.
- **R7b: config-defined custom agents.** A non-empty root `agents.<id>` outside
  the fixed roster now compiles into a real role tool (`media-gen` →
  `subagent_media_gen`). The selected preset supplies the route and the root
  definition supplies persona and traits. Bundled custom agents mount statically
  with the fixed roster as route-free shells so profile edits take effect per
  request; user-defined custom agents become mounted after a preset-registration
  restart. Custom agents are runtime-only in this release: the settings card
  does not render them yet (its schema carries the DSH baseline document, not
  the bundled `agents` block).

## Compatibility

The package admits `>=0.2.0-rc.2 <0.3.0-0`. See the README for the verified host
builds, current hook support matrix and test commands.
