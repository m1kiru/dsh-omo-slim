# Задача R1c (холодный старт, полная спека)

Репозиторий: /home/makiru/Projects/dsh-omo-slim
Состояние: R0 commit 075038b (каркас), R1a commit 832cc0d (engine/ 46/46), R1b commit 3d23eef (engine/compile.js 83/83, package.json files+=engine, exports+=./engine ./engine/compile). Рабочее дерево чистое. Push не выполнять (remote нет).

## Шаг 0 (обязательный, первым делом): сохранить спеку в файл

Записать всю эту спеку (разделы «Шаг 0»–«Шаг 5» и «Проверки/Commit/Отчёт») в /home/makiru/Projects/dsh-omo-slim/R1C_SPEC.md дословно. Это защитит от потери контекста при checkpoint-сбоях. Перед началом работы читать этот файл повторно не нужно — у тебя уже есть полная спека в промпте.

## Шаг 1: прочитать артефакты-источники

Все локальные, обязательно прочитай перед написанием кода:
- /tmp/opencode/omoslim-ref/agents.json — 8 агентов: defaultSkills, defaultMcps, description, permission, protected, defaultDisabled
- /tmp/opencode/omoslim-ref/personas/*.md — полные персоны: orchestrator.md (3210 chars), explorer.md, oracle.md, designer.md, fixer.md, observer.md, council.md, councillor.md, council-section.md, rules/*.md (READONLY_FILE_OPERATIONS_RULES, WRITABLE_FILE_OPERATIONS_RULES, SCOPED_VALIDATION_RULES, USER_REQUEST_RULE), council-trigger.md, council-wording.md
- /tmp/opencode/omoslim-ref/prompts.md — порядок поиска prompt-файлов

## Шаг 2: preset/role-ids.js

ROSTER = 8 ролей omo-slim: orchestrator, explorer, oracle, designer, fixer, observer, council, councillor.
ROLE_TOOLS: каждая роль кроме orchestrator получает toolName `subagent_<role>`; council → `subagent_council`.
COUNCIL_SEATS = ['councillor-alpha', 'councillor-beta', 'councillor-gamma'].
DEFAULT_DISABLED = ['observer'].
PROTECTED = ['orchestrator', 'councillor'].

## Шаг 3: preset/config.js

Подключить engine/index.js: `resolveConfig(rawText) → {config, effectiveAgents, warnings}`.
Приоритеты конфига (как в omo-slim): $OH_MY_DSH_SLIM_CONFIG → named profile (omdsProfiles.read) → native settings (configEditor ns) → legacy $DSH_HOME/oh-my-dsh-slim.json → bundled defaults.
Возвращает {config, effectiveAgents, warnings}.

## Шаг 4: preset/preset.js

definition.plugins собирается через `compilePatch(effectiveAgents, {personas: PERSONAS, presetId:'omo-slim', presetName:'OMO Slim'})` из engine/compile.js. PERSONAS — из preset/personas.js (см. шаг 5).

## Шаг 5: preset/personas.js (новый файл)

Статические JS-строки персон из /tmp/opencode/omoslim-ref/personas/*.md. Экспорт:
```
export const PERSONAS = {
  orchestrator: `...`,
  explorer: `...`,
  oracle: `...`,
  designer: `...`,
  fixer: `...`,
  observer: `...`,
  council: `...`,
  councillor: `...`
};
```
Плейсхолдеры правил (READONLY_FILE_OPERATIONS_RULES и т.д.) уже развёрнуты in-place в .md файлах — вставлять содержимое как есть. Для orchestrator.md оставить ${...}-плейсхолдеры как комментарии (они заполняются динамически из конфига).

## Шаг 6: preset/roles.js

definition строки dsh-tool-subagent: {roleId, persona: PERSONAS[roleId], description, tools, deny, mcps, model: config.model (provider/model одной строкой из compile), variant, temperature, reasoningEffort, maxTokens, disabled}.
inheritModelFrom: 'session' → route=null; 'orchestrator' → route=orchestrator route.

## Шаг 7: preset/role-mcp.js

mcpServers из config.mcpServers; mcps-список роли → подключение через @deepseek-ai/dsh-mcp-client (host-import как в ninipa role-mcp.js). Советникам и council mcps запрещены (compile уже drop-ает, но double-check).

## Шаг 8: preset/subagent-roles.js

Маршрут/effort/temperature из compile output; parentRoute для inheritModelFrom:'session'; maxTokens clamp по opts.modelMaxTokens.

## Шаг 9: preset/council-mode.js

Активен при >=2 включённых местах (config.council.seats или council.presets). Секция council-mode в orchestrator-промпт: текст council-section.md с wording v2 (subagent/agent/sessionID). Trigger: COUNCIL_TRIGGER_PATTERN из council-trigger.md.

## Шаг 10: preset/defaults.json

8 ролей, DEFAULT_AGENT_MCPS: orchestrator ["*","!context7"], explorer ["context7","gh_grep"], остальные [].

## Шаг 11: client/client.js

ROSTER обновить до 8 ролей для UI-карточки (модели, effort, mcps per role). VERSION не трогать (0.1.0).

## Шаг 12: НЕ трогать

cordis.patch.yml (3 строки уже корректны), lib/ (кроме config.js), engine/ (уже готов).

## Проверки

- `node --check preset/*.js lib/*.js client/client.js engine/*.js` — все OK, exit 0
- `node --test 'engine/test/*.test.mjs'` — 83+ pass, 0 fail (через glob, каталог Node 24 не принимает)
- Новый тест preset/test/roles.test.mjs (или расширение существующего): 8 ролей появляются, observer disabled, protected не disable-ятся, inheritModelFrom route, mcps scoped, council seats при >=2
- `grep -rn '@deepseek-ai' preset/` — только в role-mcp.js (host-import), больше bare-импортов нет

## Ограничения

- НЕ трогать ~/.dsh
- НЕ добавлять новые npm-зависимости
- НЕ запускать DSH
- НЕ выполнять git push (remote нет)
- Если инструменты отваливаются («Unknown tool») — один перезапуск попытки, затем отчёт

## Commit

`git add -A && git -c user.name=m1kiru -c user.email=m1kiru@github.com commit --author='m1kiru <m1kiru@github.com>' -m 'R1c: integrate 8 omo-slim roles with engine'`

## Отчёт ≤25 строк

- созданные/изменённые файлы
- результат node --check (N/N OK)
- результат node --test (tests/pass/fail)
- commit sha
- одна строка на файл (что изменилось)
- открытые вопросы для R1d
