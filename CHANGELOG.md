# Changelog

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

## Compatibility

The package admits `>=0.2.0-rc.2 <0.3.0-0`. See the README for the verified host
builds, current hook support matrix and test commands.
