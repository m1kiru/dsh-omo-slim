# R11_SPEC - OpenCode parity: the plugins the OpenCode profile ran and omo-slim never had

## Task

The port of the OpenCode profile left four features behind, because they were
OpenCode plugins rather than omo-slim hooks: the tool output cap, the cache
manager, the DCP strategies with their custom prompts, the provider quota
probe. The media-gen agent lost its video path on the way. This round ports
what is portable and states plainly what is not.

## Seams (verified against the host packages, 0.2.3-alpha.4)

- `tools/post-execute` receives `(exec, result, next)` and a listener may
  return `{ kind: 'accept', content: [...] }`; the host then replaces the
  result content. The waterfall stops at the first listener that returns a
  decision, so the safety note (sandbox-strip) and the repeat warning
  (tool-loop-guard) are registered before the cap.
- `session/event` carries `assistant/message` with `usage`, whose
  `cacheReadTokens` / `cacheWriteTokens` are the disjoint cache counters.
- `ctx.tools.register(defineTool(...))` registers one model-facing tool;
  `@deepseek-ai/dsh-tools` is reached through `hostImport` (bridge.js).
- The host compaction policy is `@deepseek-ai/dsh-compaction-basic`; its
  default `thresholdRatio` is 0.8.
- `@deepseek-ai/dsh-output-retention` is the host retention primitive
  (`ItemRetainer` / `TextRetainer`).

## What was ported

1. `preset/output-retention.js` - the cap (300 lines / 16 KiB), UTF-8 safe,
   with a notice that says what was dropped. Failed results untouched.
2. `preset/cache-lifecycle.js` - per-session prompt-cache TTL bookkeeping.
3. `engine/dcp.js` - the `dcp` block: strategies resolve into host policy rows
   (`compaction-basic` or `dsh-dcp`), custom prompts become orchestrator
   guidance.
4. `preset/quota-probe.js` - the read-only `quota_status` tool.
5. `config/bundled.jsonc` - `media-gen` may call `generate_image` next to
   `image_generate_advanced` and `video_generate`.

## What was not ported, and why

- **The cache keepalive.** DSH exposes no prompt-cache control seam: the
  provider owns the cache and no request option extends a TTL. The keepalive
  ping of `opencode-cache-manager` cannot be reproduced, and the row says so
  instead of simulating it.
- **DCP custom prompts as summarizer prompts.** The DSH DCP backend
  (`@aiwayds/dsh-dcp`) is deterministic and never calls a model, so a prompt
  cannot steer it. The prompts are carried into the orchestrator persona as
  guidance and the prompt text says what they are.
- **A ClaudeHub-specific balance endpoint.** The port does not guess one. The
  endpoint comes from the row config or the environment, and without it the
  tool reports that no endpoint is configured.

## Checks

- `node --check preset/*.js engine/*.js client/client.js`
- `node --test 'engine/test/*.test.mjs'` (97 pass)
- `node --test 'preset/test/*.test.mjs'` (103 pass)
- `node --test 'test/*.test.mjs'` (222 pass, 1 fail: `test/prompt-files.test.mjs`
  "an unreadable file is ignored with a warning" - the test needs a file that
  cannot be read, and the sandbox runs as uid 0, which reads it anyway)
- `node test/client-card.test.mjs`, `node scripts/t0-validate.mjs`

## Still owed by the profile repository

This package cannot wire host rows, dependencies or MCP servers: those live in
the profile's own `package.json` and `cordis.patch.yml`.

- `@jayyuen66/dsh-rtk` on the alpha line (not `@deeptrial/dsh-bash-rtk`, whose
  peers pin the `0.0.1-rc.x` host packages).
- The `compaction-basic` row with the resolved `thresholdRatio`, or the
  `dsh-dcp` row with the resolved strategy knobs.
- The `claudehub-media` MCP server for `media-gen`, and the balance endpoint
  for `quota_status`.
