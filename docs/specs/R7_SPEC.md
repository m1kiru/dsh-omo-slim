# R7: самодостаточные настройки OMO Slim и пользовательские агенты

## Статус

R7a и R7b реализованы. R7b добавляет роли для config-defined custom agents из
корневого `agents.<id>` вне ROSTER; спецификация и тесты перечислены ниже.

## Цель и границы

DSH-плагин не читает пользовательские `~/.config/opencode` и `~/.dsh`
prompt/config-файлы. Активный конфиг OMO Slim и выбранные prompt-appends
поставляются в репозитории как package-bundled defaults. Существующие DSH
override-каналы остаются выше bundled defaults.

## R7a: bundled defaults

Порядок источников, сверху вниз:

1. `OH_MY_DSH_SLIM_CONFIG` (JSON/JSONC, явный путь)
2. named profile (`omdsProfiles.read`)
3. profile snapshot `profile.json` (`OH_MY_DSH_SLIM_PROFILE_DIR`)
4. native settings (`configEditor`, namespace `dsh-omo-slim`)
5. `$DSH_HOME/oh-my-opencode-slim.jsonc`, затем `.json`, затем legacy
   `$DSH_HOME/oh-my-dsh-slim.json`
6. workspace `.opencode/oh-my-opencode-slim.jsonc`, затем `.json`
7. package `config/bundled.jsonc`, путь от `import.meta.url`

`preset/defaults.json` (DSH baseline) остаётся базой при любом источнике.
Live OpenCode config dir не читается ни на одном уровне: `$OPENCODE_CONFIG_DIR`
и `~/.config/opencode` полностью исключены.

Prompt dirs: workspace `.opencode/oh-my-opencode-slim/` → `$DSH_HOME/oh-my-opencode-slim/`
(либо `$HOME/.dsh/oh-my-opencode-slim/`, если `DSH_HOME` не задан) → package
`prompts/`. Семантика replace/append и лимит 64 KiB не меняются.

### Перевод bundled-документа

`config/bundled.jsonc` хранится дословно в upstream-форме и не правится.
При загрузке он проходит `translateOpenCodeDocument`:

- `presets.<name>.<role>` — каждый пресет переводится в compact role shape.
  Первый элемент `model` (строка `provider/model` или `{id, variant}`)
  разбирается на `provider`/`model`, `variant` сохраняется. Остальные поля
  (`skills`, `mcps`, `temperature`, `tools`, `deny`, `enabled`, `personaAppend`,
  `maxTokens` и т.п.) проходят как есть.
- Неизвестный ключ роли (например `bogus`) — warning
  `presets.<name>.<role>.<key>` и skip этого ключа.
- `model` без `provider/` — warning и отсутствие route.
- `agents.*`, `council.*`, `fallback`, `disabled_*`, `mcpServers` и прочие
  top-level ключи сохраняются дословно; исполнение не добавляется. `agents.*`
  вне ROSTER по-прежнему warn+skip (`agents.media-gen`), council-места вне
  `alpha`/`beta`/`gamma` — warn+skip (`reasoning`, `kimi`, `qwen`, `glm`,
  четыре warning-а).

Тот же перевод применяется к `oh-my-opencode-slim.json[c]` из `DSH_HOME` и
workspace. Legacy `oh-my-dsh-slim.json` остаётся DSH-формы и не переводится.

### Артефакты

- `config/bundled.jsonc` — дословная копия активного
  `~/.config/opencode/oh-my-opencode-slim.jsonc` (199 строк, JSONC-комментарии
  сохранены).
- `prompts/orchestrator_append.md`, `prompts/explorer_append.md`,
  `prompts/designer_append.md`, `prompts/council_append.md`.
- `reflections/` не переносится: в источнике это только `sessions/`, ссылок на
  него в конфиге и append-файлах нет.
- `package.json` `files` включает `config` и `prompts`.

### Отступления и следствия

- Bundled appends меняют финальные persona explorer и designer. Тест
  `test/upstream-prompts.test.mjs` сверяет их с upstream-текстом плюс
  bundled append; это ожидаемо, не регрессия.
- `test/isolate-env.mjs` выставляет `OH_MY_DSH_SLIM_CONFIG` в несуществующий
  путь и `OH_MY_DSH_SLIM_PROFILE_DIR` в пустой каталог, поэтому suite по
  умолчанию проверяет DSH baseline, а не bundled-документ. Тесты bundled
  семантики используют временные `DSH_HOME`/workspace.
- `preset/test/opencode-config.test.mjs` переписан под bundled-трансляцию:
  проверяются `default` и `opencode-free`, отсутствие чтения OpenCode dir,
  pass-through inert-ключей, компиляция `media-gen` в custom role и
  предупреждения для четырёх council-мест.
- Host-row audit (`scripts/audit-host-rows.mjs`) при отсутствии
  `DSH_HOST_REFERENCE_DIR` печатает SKIP; row-количество совпадает с
  baseline R6 плюс одна статическая custom-строка.

## R7b: кастомные агенты (реализовано)

Определённые в корневом `agents` имена вне восьми фиксированных ROSTER
считаются custom roles. Компилятор создаёт subagent row с безопасным
`subagent_<sanitized-name>` toolName (`[a-z0-9_]`, разделители → `_`), persona
из `prompts[roleId]` → `prompt` → `description`, route `provider/model` в
`config.model`, clamp `maxTokens` по `opts.modelMaxTokens` и MCP-фильтрацию
через `applyListFilter` с пустым fallback. `presets.<name>.<id>` без корневого
определения ролью не является: warning `presets.<name>.<id>` и skip. Пустой
корневой object — warning `agents.<id>` и skip.

Пакетный документ `config/bundled.jsonc` содержит `agents.media-gen`, поэтому
`mountRoleRows()` статически добавляет `media-gen` после фиксированных строк.
У статической строки есть `roleId`/`toolName`/`custom`/`description`/persona, но
нет `definition.route` и `config.model`: маршрут (и остальные traits, включая
temperature) читается из выбранного профиля на каждый запрос, поэтому правка
профиля не перекрывается mount-time snapshot. `roles.roleDefinition` и
`roleIds` возвращают bundled custom-роли даже если `loadConfig()` в текущем
окружении эту роль не содержит.

Физических мест Council остаётся три (`alpha`/`beta`/`gamma`); четыре
upstream-места `reasoning`/`kimi`/`qwen`/`glm` не синтезируются и остаются
warning+skip.

Отложенный gap: settings card не отображает config-defined custom agents
(`media-gen`). Snapshot карточки строится из DSH baseline
(`preset/defaults.json`), где ключа `agents` нет; расширение схемы и
profile persistence под custom agents в R7b не входит. Runtime-поддержка
(compile, mount, resolve, MCP/persona) полная; UI-блок для custom agents
остаётся отдельной задачей.

## Проверки

`node --check` изменённых файлов, `node --test` для `engine/test`,
`preset/test`, `test/*.test.mjs`, `test/client-card.test.mjs`,
`node scripts/t0-validate.mjs`, `node scripts/audit-host-rows.mjs` (при
доступности), `git diff --check`. Тесты используют временные HOME/DSH_HOME и
не трогают реальный `~/.config/opencode`.
