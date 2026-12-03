# dsh-omo-slim

oh-my-opencode-slim-style specialist subagent delegation preset for DeepSeek
Harness (DSH): a declarative agent preset with an orchestrator, six specialist
roles and a three-seat council, background-first delegation and JSON-driven
configuration.

## Status

R0 scaffold. Vendored mechanically from `ninipa/oh-my-dsh-slim@0.8.10`; no logic
was rewritten. Rebranding of identifiers and UI text is not complete yet: the
preset display name, the legacy config file name `oh-my-dsh-slim.json` and
`OH_MY_DSH_SLIM_*` / `OMDS_*` environment variables and log prefixes are kept
intentionally for compatibility.

Version gate: DSH `>=0.2.0-rc.2 <0.3.0-0`. Core `0.2.3` was added to
`ADMITTED_PRERELEASE_CORES`, so `0.2.3-alpha.3` is admitted but not verified.

## Provenance

- `ninipa/oh-my-dsh-slim` 0.8.10 (MIT, Copyright (c) 2026 oh-my-dsh-slim
  contributors) — the upstream code base, transplanted as is.
- `alvinunreal/oh-my-opencode-slim` (MIT, Copyright (c) 2025 alvinunreal) —
  origin of the agent persona text and role design.
- Modifications in this package: Copyright (c) 2026 m1kiru.

See `LICENSE` for the full text and attribution.

## Install

Remove any previous `oh-my-dsh-slim` installation first: both packages register
an agent preset and a profiles registry row under different ids, but their
settings cards, RPC paths and profile ids would otherwise coexist and confuse
the preset picker.

Then install this local directory, either from the web UI
(Plugins -> Add plugin, point at `/home/makiru/Projects/dsh-omo-slim`) or:

```
dsh plugin --profile web add /home/makiru/Projects/dsh-omo-slim
```

A full DSH restart is required: the bundle patch and the client module are read
at boot.

## Layout

- `lib/` — host-side companion: version gate, settings form, profiles registry,
  RPC transport.
- `preset/` — the declarative agent preset and its role plumbing.
- `client/` — browser half of the settings card.
- `cordis.patch.yml` — bundle patch naming the three rows.