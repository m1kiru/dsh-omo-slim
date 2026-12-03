# R4 SPEC (verbatim)

Продолжение в той же сессии (HEAD 684da02, дерево чистое; полный пакет установлен в профиль web как link:, пользователь видит китайский UI и спрашивает почему). Задача R4: убрать китайский из пользовательских строк. Репо /home/makiru/Projects/dsh-omo-slim.

### Шаг 0: запиши эту спеку дословно в docs/specs/R4_SPEC.md.

### Шаг 1: инвентаризация (bounded)
- grep по репо pattern '\p{Han}' (ripgrep unicode), include '*.{js,json,md,yml}', limit 100: перечисли ВСЕ файлы с китайскими строками. ИСКЛЮЧИ из правок test/fixtures/ (pinned blob hashes upstream-v0.5.3) и vendor/.
- client/client.js: как выбирается язык карточки (объекты локалей zh ~строка 300 и en ~строка 405, код выбора), что такое BUNDLED_PROFILE_NAME и locale-ключ слота.
- preset/preset.js: definition.name (сейчас 极简角色委派); engine/compile.js: метаданные presetName; lib/index.js и lib/profile-registry.js: описания Config-схемы и displayName профилей; preset/defaults.json: displayName/description ролей.
- /nix/store/y6xz0s4bj3apblj0pap0vgr7qkgls0q5-deepseek-harness-0.2.3-alpha.3/libexec/dsh/packages/preset/agent-preset/skills/dsh-doc/references/ui-plugin.md: раздел Client locale, как клиент узнаёт язык хоста (ctx.locale или аналог). НЕ выдумывай API.

### Шаг 2: имя пресета
- Пользовательское имя пресета везде → 'OMO Slim' (definition.name в preset/preset.js, метаданные compile, label слота/BUNDLED_PROFILE_NAME, displayName в defaults если есть).
- НЕ менять: id dsh-omo-slim, preset-dsh-omo-slim, имена строк, RPC /dsh-omo-slim, env OH_MY_DSH_SLIM_*/OMDS_*, сервис omdsProfiles, legacy-файл oh-my-dsh-slim.json, log-префиксы.

### Шаг 3: карточка настроек
- Добавь полную ru-локаль (перевод всех ключей en-объекта, включая orchestratorNote/orchestratorGroup/mcps/mcpsHint и строки council/profiles/errors).
- Выбор языка: хост-locale начинается с 'ru' → ru; иначе en. zh как fallback убрать (zh-объект можно удалить целиком, если на него нет внешних ссылок; если тесты ссылаются — обновить тесты).
- Механизм получения языка хоста — только подтверждённый в шаге 1 (ctx.locale/Client locale). Если подтверждённого API нет: детект через navigator.language с fallback en, задокументируй как reasoned divergence.

### Шаг 4: остальные пользовательские строки
- Описания Config-схемы (lib/index.js), displayName/диалоги профилей (lib/profile-registry.js), подписи в defaults.json → en или ru (карточка ru, schema descriptions en допустимы).
- Персоны и role-wording: проверь, что текст персон английский (источник omo-slim); китайские вставки ninipa в persona suffix/role description заменить английскими эквивалентами. Host-предложения (child-defaults sentence хоста) НЕ трогать.
- Логи/warnings остаются en.

### Шаг 5: тесты
- Обнови client-card.test.mjs и любые тесты, ассертящие китайские строки или имя пресета (preset/test/, test/upstream-prompts если сверяет персоны с fixtures: fixtures НЕ менять, меняй только код персон если они китайские; если тест сверяет с pinned fixture иfixture китайский — сообщи, не ломай pinned hashes).

### Проверки (точные команды + exit codes)
1. node --check preset/*.js engine/*.js client/client.js lib/*.js
2. node --test 'engine/test/*.test.mjs'
3. node --test 'preset/test/*.test.mjs'
4. node --test 'test/*.test.mjs'
5. node test/client-card.test.mjs
6. node scripts/t0-validate.mjs
7. grep -P '\p{Han}' по репо вне fixtures/vendor: ожидаемо 0 совпадений в пользовательских строках (README.zh.md если существует — удалить или оставить? удали, если есть).

### Ограничения
Сеть запрещена; ~/.dsh НЕ трогать; DSH не рестартить; push не выполнять (remote нет); новые зависимости не добавлять; engine/ без DSH-импортов; test/fixtures и vendor не менять; «Unknown tool» → один перезапуск, затем отчёт.

### Commit
git add -A && git -c user.name=m1kiru -c user.email=m1kiru@github.com commit --author='m1kiru <m1kiru@github.com>' -m 'R4: localize settings UI to ru/en, rename preset display to OMO Slim'

### Отчёт ≤20 строк
Файлы с китайским до/после; механизм выбора языка (цитата docs или divergence); результаты 7 проверок; commit sha; подтверждение что ids/RPC/env не менялись; что пользователю делать (рестарт dsh web).
