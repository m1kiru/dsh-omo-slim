Продолжение в той же сессии (R2 закоммичен bbbe3ca, дерево чистое). Задача R3 двумя фазами: A) оставшиеся 7 config-хуков omo-slim по правилу verify-or-degrade; B) финальные docs + полная регрессия. Репо /home/makiru/Projects/dsh-omo-slim.

### Шаг 0 (первым делом): запиши эту спеку дословно в R3_SPEC.md в корне репо.

### Фаза A, шаг 1: источники (read-only, bounded)
- /tmp/opencode/omoslim-ref/hooks.json: метаданные хуков (имя, файл, назначение, точка подключения).
- Исходники omo-slim: /home/makiru/.cache/opencode/npm/oh-my-opencode-slim@3.0.8/1795435903603/node_modules/oh-my-opencode-slim/dist/ — по file-полям hooks.json; если файл большой chunk, grep по имени хука и читай ±60 строк вокруг совпадений.
- Хост docs: glob tools.md/goal под /nix/store/y6xz0s4bj3apblj0pap0vgr7qkgls0q5-deepseek-harness-0.2.3-alpha.3/libexec/dsh/ (R2 подтвердил docs/subsystems/tools.md: tools/pre-execute (exec,next)→PreToolDecision, tools/post-execute замена content) + dsh-doc references.
- Уже подтверждённые механизмы в репо: preset/tool-loop-guard.js (pre/post-execute), preset/subagent-roles.js (agent/request), preset/role-composition.js (agent/created), systemPrompt.section (phase-reminder/council-mode).
ПРАВИЛО BOUNDED VERIFY: на каждый хук максимум один docs-источник + один code-пример. Механизм не подтверждён за эти два чтения → честный inert-модуль с warnOnce '<name>: not supported on this DSH line', экспортируемое ядро + тест, НЕ углубляться и НЕ выдумывать API.

### Фаза A, шаг 2: семь хуков (отдельные модули preset/<name>.js по существующей конвенции)
1. search-path-guard: tools/pre-execute на fs-search инструментах; несуществующий path → deny с model-facing reason (листинг родителя/подсказка), по образцу omo-slim. Механизм уже подтверждён loop-guard.
2. absolute-path-rescue: pre-execute; мутация args допустима ТОЛЬКО если docs явно подтверждают форму PreToolDecision с изменением args; иначе деградация до deny-with-hint или inert+warn.
3. apply-patch: проверь config-флаг applyPatch у @deepseek-ai/dsh-tool-fs (docs/исходник хоста). Если есть — включи applyPatch:true в fs-строке writable-ролей (config-level порт, задокументируй как reasoned divergence; обнови host-row-audit ожидания, тесты должны остаться зелёными). Если флага нет или ломает аудит — inert+warn.
4. chat-headers: проверь, exposes ли agent/request/session-header поверхность кастомные headers. Не подтверждено → inert+warn (attribution headers OpenCode-специфичны).
5. cache-monitor: проверь usage/cache поля в результатах запросов/событиях. Не подтверждено → inert+warn.
6. foreground-fallback: DSH делегирование уже background-first (backgroundMode continuable). Порт: pre-execute guard на subagent_* инструментах, отклоняющий foreground/sync режим, ТОЛЬКО если форма args подтверждена docs/исходником tool-subagent; иначе inert+warn (не дублируй phase-reminder секцию).
7. deepwork-goal: systemPrompt.section dynamic goal-дисциплина только top-level (паттерн phase-reminder), активна только если состояние goal детектируется через подтверждённый сервис/событие dsh-tool-goal; иначе inert+warn.

### Фаза A, шаг 3: гейтинг
Расширь IMPLEMENTED_HOOKS/HOOK_ROWS/hookGating в preset/config.js: реализованные хуки монтируют rows; inert остаются warn-once; disabled_hooks снимает rows/секции для всех 10 имён единообразно. engine/ остаётся чистым без DSH-импортов. Монтаж rows в preset/preset.js рядом с phase-reminder/tool-loop-guard; lib/profile-registry.js гейт профила не сломать.

### Фаза A, шаг 4: тесты preset/test/hooks-v2.test.mjs
Ядро каждого реализованного хука; гейтинг по каждому из 10 имён; inert-модули экспортируют статус и не падают при apply без ctx.on.

### Фаза A, проверки + commit
1. node --check preset/*.js engine/*.js client/client.js
2. node --test 'engine/test/*.test.mjs'
3. node --test 'preset/test/*.test.mjs'
4. node --test 'test/*.test.mjs'
5. node test/client-card.test.mjs
6. node scripts/t0-validate.mjs
git add -A && git -c user.name=m1kiru -c user.email=m1kiru@github.com commit --author='m1kiru <m1kiru@github.com>' -m 'R3: remaining config-gated hooks (verified ports + honest degradation)'

### Фаза B: docs + финальная регрессия
- README.md переписать под dsh-omo-slim (English, как остальной пакет): что это; установка (Plugins → Add plugin локальный путь / dsh plugin --profile <p> add <path>), рестарт при restart-required; выбор пресета; конфиг-файлы и приоритеты; обзор 31-ключевой схемы (ссылка engine/schema.js); таблица 8 ролей; council; МАТРИЦА ПОДДЕРЖКИ ХУКОВ (implemented/degraded/inert + механизм); known limitations (нет live-редактирования пресета, периферия out of scope v1: multiplexer/interview/marketplace/ACP/backgroundJobs/TUI); attribution MIT ninipa + alvinunreal; команды тестов.
- CHANGELOG.md создать: запись 0.1.0 с сводкой R0–R3. Версию НЕ менять (0.1.0). LICENSE не трогать.
- R0_SPEC.md/R1C_SPEC.md/R2_SPEC.md/R3_SPEC.md перенести в docs/specs/ ТОЛЬКО если grep по репо не найдёт ссылок на них в коде/тестах; иначе оставить.
- Повторить все 6 проверок (точные команды + exit codes).
git add -A && git -c user.name=m1kiru -c user.email=m1kiru@github.com commit --author='m1kiru <m1kiru@github.com>' -m 'docs: README, CHANGELOG, spec cleanup for v1'

### Ограничения
Сеть запрещена (npm install не делать); ~/.dsh не трогать (чтение /nix/store и кэша opencode можно); DSH не запускать; git push не выполнять (remote нет); новые зависимости не добавлять; engine/ без DSH-импортов; «Unknown tool» → один перезапуск попытки, затем отчёт.

### Отчёт ≤25 строк
Таблица 7 хуков: статус + подтверждённый механизм (цитата/файл) или причина inert; результаты 6 проверок обеих фаз; два commit sha; дерево чистое; что осталось (только пользовательские блокер: spike-приёмка и remote).
