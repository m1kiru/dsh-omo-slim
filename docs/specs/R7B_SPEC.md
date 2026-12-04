# R7b: config-defined custom agents

## Задача

R7a вшил `config/bundled.jsonc` и `prompts/` в пакет. В документе есть
`agents.media-gen`; пресеты `default` и `opencode-free` ссылаются на него, но
компилятор такие имена warn+skip'ал. R7b делает их полноценными ролями.

Пользовательская формулировка: «не использовались существующие настройки, а ты
просто прописал всё связанное с oh-my-opencode-slim в dsh-omo-slim». Поэтому
кастомные агенты определяются документом пакета, а не живым
`~/.config/opencode`.

## Правила

- **Custom role** — имя в top-level `agents` вне фиксированного ROSTER
  (`orchestrator, explorer, oracle, designer, fixer, observer, council,
  councillor` и трёх мест совета), с непустым object-определением.
- **toolName**: `subagent_<sanitized>`, где sanitized = lowercase, `[a-z0-9_]`,
  разделители (`-`, `.`, прочее) заменяются на `_`, недопустимые символы
  отбрасываются. `media-gen` → `subagent_media_gen`.
- **Персона**: `opts.personas[roleId]` (файлы prompt) → `agents.<id>.prompt` →
  `agents.<id>.description`.
- **Маршрут** одной строкой `provider/model` в `config.model`; `maxTokens`
  clamp по `opts.modelMaxTokens`; `mcps` через `applyListFilter` с fallback `[]`.
  Это те же правила, что у roster-ролей.
- **Слои**: root `agents.<id>` — база (prompt, permission, temperature);
  `presets.<name>.<id>` — model/skills/mcps выбранного пресета; advanced roles —
  поверх. `presets.<name>.<id>` без root-определения ролью не является:
  warn+skip.
- **Монтирование**: строки кастомных агентов пакетного документа монтируются
  статически вместе с ROSTER (`mountRoleRows`), читая живые настройки на каждый
  запрос. Пользовательские агенты из DSH_HOME/workspace компилируются в
  `loadConfig`, но строка появляется после перезапуска preset-регистрации.
- **Council**: физических мест три (`alpha`/`beta`/`gamma`). Четыре upstream-места
  `reasoning`/`kimi`/`qwen`/`glm` остаются warn+skip; четвёртое место не
  синтезируется.
- **Client**: в этой ревизии UI-блок custom agents не делается. Snapshot
  карточки строится из DSH baseline (`preset/defaults.json`), ключа `agents`
  там нет; расширять `lib/config-settings.js` и profile persistence запрещено.
  Фиксированный ROSTER в карточке остаётся без изменений.

## Границы

- `~/.config/opencode` и `~/.dsh` не читаются и не пишутся.
- `test/fixtures/upstream-v0.5.3` и `vendor/` не меняются.
- `engine/` остаётся чистым ESM без зависимостей и `@deepseek-ai` импортов.
- Если host-row-audit ломается — стоп без коммита.

## Тесты

`preset/test/custom-agents.test.mjs` на tmp-фикстурах проверяет эмиссию,
`toolName === 'subagent_media_gen'`, маршрут и персону. Она также читает
`config/bundled.jsonc` и подтверждает отсутствие warning `agents.media-gen`.
Settings card и profile persistence для custom agents не меняются; UI
отображение отложено отдельной задачей.

## Проверки

```
node --check engine/compile.js engine/index.js preset/config.js \
  preset/roles.js preset/role-composition.js preset/role-mcp.js \
  preset/subagent-roles.js
node --test engine/test/*.test.mjs
node --test preset/test/*.test.mjs
node --test test/*.test.mjs
node test/client-card.test.mjs
node scripts/t0-validate.mjs
node scripts/audit-host-rows.mjs   # SKIP без reference host
git diff --check
```

Baseline R7a: engine 85/85, preset 57/57, test/ 222 pass / 0 fail / 7 skipped.

## Files

`engine/compile.js`, `engine/index.js`, `preset/config.js`, `preset/role-ids.js`,
`preset/roles.js`, `preset/role-composition.js`, `preset/subagent-roles.js`,
`preset/role-mcp.js`, `preset/preset.js` (без изменений, если mount уже общий),
`preset/test/custom-agents.test.mjs`, `preset/test/opencode-config.test.mjs`,
`preset/test/roles.test.mjs`, `engine/test/compile.test.mjs`,
`test/package.test.mjs`, `docs/specs/R7_SPEC.md`, `README.md`, `CHANGELOG.md`.

`client/client.js` и `lib/config-settings.js` в R7b не меняются: settings card
и profile persistence для custom agents вынесены в отдельную задачу.

Превышение «примерно шести файлов» объяснено: без правки `roles.js` и
`role-composition.js` смонтированная кастомная строка падала бы на
`unknown role`, а без `preset.js`/`mountRoleRows` агент не появлялся бы вовсе.
