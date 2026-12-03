# dsh-omo-slim compatibility spike

Minimal bundle that checks whether the declarative preset shell loads on **DSH 0.2.3-alpha.3**. It is not the full dsh-omo-slim engine and role set. It carries one preset declaration (empty persona prefix, read-only filesystem tools), one row for this package's own no-op entry, and nothing else.

## Install and verify

1. In DSH, open **Plugins → Add plugin** and select the local directory `/home/makiru/Projects/dsh-omo-slim/spike` (absolute path; adjust if the repository lives elsewhere).
2. Confirm the bundle row appears in **Plugins** and reports activation without errors. Restart DSH only if the plugin manager says the change is not live (`restart-required`).
3. Open **Settings → Agent presets**, select **OMO Slim Spike**, then start a **new session**.
4. Check the outcome:
   - The preset is listed and selectable.
   - The new session starts and accepts a message.
   - No activation error for `@local/dsh-omo-slim-spike` or `preset-dsh-omo-slim-spike`.

## Where failures show up

- **Plugins** tab: the row state and diagnostic for both rows is the authoritative answer.
- `$DSH_HOME/logs/startup-<timestamp>-<uuid>.log`: written when a required plugin fails at startup (default `$DSH_HOME` is `~/.dsh`).
- `<profile>/.plugin-manager/logs/`: pnpm/install diagnostics for bundle installation.
- `~/.dsh/profiles/<profile>/.dsh-market/log.ndjson`: market log path from the spike brief; DSH 0.2.3-alpha.3 keeps no such writer, so treat it as optional and use the locations above.

A successful run proves only that the bundle package and the minimal preset composition load on this host line. It says nothing about the engine, agent roles, or full dsh-omo-slim behavior.

## Bundle contents

- `package.json`: local bundle manifest with `dsh.bundle.patch`.
- `cordis.patch.yml`: placeholder package row plus the `preset-dsh-omo-slim-spike` declaration.
- `lib/index.js`: no-op `apply()` so the package resolves as a plugin.
