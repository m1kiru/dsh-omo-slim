Продолжение в той же сессии (R1d закоммичен 3a35a0d: engine 85/85, preset 11/11, test/ 213: 207 pass 0 fail 6 skipped, client-card OK). Задача R2: поведенческие хуки v1 + гейтинг disabled_hooks. Репо /home/makiru/Projects/dsh-omo-slim.

### Шаг 0 (первым делом): запиши эту спеку дословно в R2_SPEC.md в корне репо (защита от потери контекста при checkpoint).

### Шаг 1: чтение источников (read-only)
- /tmp/opencode/omoslim-ref/hooks.json: метаданные 20 хуков omo-slim (описания, точки подключения).
- preset/early-close-context.js, preset/council-mode.js, preset/roles.js: рабочие примеры systemPrompt.section, динамического text(context), перехвата tools.register в этом коде.
- /nix/store/y6xz0s4bj3apblj0pap0vgr7qkgls0q5-deepseek-harness-0.2.3-alpha.3/libexec/dsh/packages/preset/agent-preset/skills/dsh-doc/references/practices.md и tool-design.md: подтверди, какие события/перехваты реально есть у хоста 0.2.3 (ctx.on, tools middleware). НЕ выдумывай API: если события нет, используй только подтверждённый механизм.

### Шаг 2: preset/phase-reminder.js (новый)
- Регистрирует systemPrompt.section (по образцу early-close-context.js/council-mode.js), динамический text: напоминание о фазовой дисциплине оркестратора (plan → dispatch → reconcile → verify; не переделывать работу запущенных lanes; отчёт не равен завершению; финальные проверки один раз на устоявшемся состоянии). Не дублируй settlement-факты early-close-context, дополни их.
- Секция только для top-level агента пресета (проверка scope как в council-mode.js), пустая для детей.
- Чистое ядро логики вынеси в экспортируемую функцию для тестов.

### Шаг 3: preset/tool-loop-guard.js (новый)
- Чистое ядро: createLoopGuard({warnThreshold=3, blockThreshold=5}) → {record(toolName, argsJson) → 'ok'|'warn'|'block', reset()}. Считает подряд идущие идентичные вызовы (toolName + стабильный hash аргументов); смена вызова сбрасывает счётчик.
- Подключение: только через подтверждённый в шаге 1 механизм. Приоритет: перехват исполнения инструмента (middleware/обёртка зарегистрированного handler; образец перехвата tools.register уже есть в roles.js). Если перехвата исполнения нет: честная деградация, модуль регистрируется, warnOnce 'tool-loop-guard: host lacks tool-execute interception on this DSH line, guard inert', ядро остаётся покрытым тестами. НЕ подделывай событие.
- warn/block действуют только если механизм реально позволяет; иначе ядро + предупреждение.

### Шаг 4: гейтинг disabled_hooks
- Читай config.disabled_hooks (engine/schema.js уже знает enum). Маппинг: 'phase-reminder' → не монтировать phase-reminder.js; 'tool-loop-guard' → не монтировать tool-loop-guard.js; 'council-inject' → council-mode.js не регистрирует секцию (сам модуль для ролей council остаётся).
- Остальные значения enum (foreground-fallback, deepwork-goal, chat-headers, cache-monitor, search-path-guard, absolute-path-rescue, apply-patch): no-op + один warn 'hook <name> not implemented in DSH port v1' (один раз на имя).
- Гейт в integration-слое (preset/config.js или точка монтажа rows); engine/ остаётся чистым, без DSH-импортов.

### Шаг 5: монтаж
Добавь rows phase-reminder и tool-loop-guard в preset/preset.js рядом с early-close-context (та же группа delegation, id по существующей конвенции локальных строк). Проверь, что host-row-audit/t0 не ломаются (локальные строки не требуют host-резолва).

### Шаг 6: тесты preset/test/hooks.test.mjs (новый)
- loop-guard ядро: 2 одинаковых → ok, 3-й → warn, 5-й → block, смена аргументов сбрасывает, reset.
- phase-reminder: экспортированное ядро выдаёт ожидаемые напоминания по состояниям.
- disabled_hooks: ['phase-reminder'] убирает row; ['council-inject'] подавляет секцию council-mode при активных местах; прочие имена no-op без падения.

### Проверки (точные команды + exit codes в отчёте)
1. node --check preset/*.js engine/*.js client/client.js
2. node --test 'engine/test/*.test.mjs' (ожидай 85+)
3. node --test 'preset/test/*.test.mjs' (11 + новые)
4. node --test 'test/*.test.mjs' (ожидай >=207 pass, 0 fail, 6 skipped)
5. node test/client-card.test.mjs
6. node scripts/t0-validate.mjs

### Ограничения
Сеть запрещена (npm install не делать); ~/.dsh не трогать (чтение /nix/store можно); DSH не запускать; git push не выполнять (remote нет); новые зависимости не добавлять; engine/ без DSH-импортов; «Unknown tool» → один перезапуск попытки, затем отчёт.

### Commit
git add -A && git -c user.name=m1kiru -c user.email=m1kiru@github.com commit --author='m1kiru <m1kiru@github.com>' -m 'R2: behavioral hooks (phase-reminder, tool-loop-guard) + disabled_hooks gating'

### Отчёт ≤25 строк
Файлы; подтверждённый механизм перехвата (или честная деградация с цитатой из docs); результаты 6 проверок; commit sha; что осталось (хуки v2, периферия).
