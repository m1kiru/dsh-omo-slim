Репо /home/makiru/Projects/dsh-omo-slim (git main, HEAD 3a35a0d, автор m1kiru <m1kiru@github.com>). Задача: совместимостный spike — минимальный пакет, который пользователь установит на DSH 0.2.3-alpha.3 через Plugins → Add plugin, чтобы проверить, что каркас грузится на этой линии хоста. Это R0 из плана: spike минимального shell ДО того, как переносить движок дальше.

### Шаг 0 (первым делом): запиши дословно R0_SPEC.md в корне репо (паттерн защиты спеки файлом).

### Шаг 1: чтение (read-only)
- package.json и cordis.patch.yml текущего пакета (уже есть).
- preset/preset.js: как объявляется пресет и строки.
- /tmp/opencode/omds-ref/host-version.js: как работает гейт ADMITTED_PRERELEASE_CORES и hostVerdict (уже добавили '0.2.3' в R0).
- /nix/store/y6xz0s4bj3apblj0pap0vgr7qkgls0q5-deepseek-harness-0.2.3-alpha.3/libexec/dsh/packages/preset/agent-preset/skills/dsh-doc/references/compositions.md — минимальный валидный пример bundle patch.

### Шаг 2: spike-пакет (минимальный, но полный по форме)
Создай в репо каталог spike/ (или test/spike/) с минимальным пакетом для локальной установки:
- package.json: name "@local/dsh-omo-slim-spike", version 0.0.1, type module, exports '.', dsh.bundle.patch → cordis.patch.yml.
- cordis.patch.yml: минимальный пресет (id preset-dsh-omo-slim-spike, name '@deepseek-ai/dsh-agent-preset', config с 1-2 базовыми плагинами, например dsh-persona с пустым prefix и dsh-tool-fs) + одна пустая строка (например локальный placeholder-plugin export apply(ctx){}).
- lib/index.js: export function apply(ctx){} (заглушка, чтобы пакет резолвился).
- README.md: инструкция установки (Plugins → Add plugin → путь к spike/, рестарт, выбрать пресет, новая сессия, что проверить: пресет появился в Settings → Agent Presets, сессия стартует, нет ошибок в ~/.dsh/profiles/web/.dsh-market/log.ndjson).

### Шаг 3: самопроверка spike без хоста
- node --check lib/index.js
- Валидность YAML: проверь, что cordis.patch.yml парсится (используй node -e с импортом yaml из vendor/js-yaml.mjs, который уже есть в репо, либо python3 -c 'import yaml; yaml.safe_load(open(...))' если PyYAML есть).
- node --check preset/preset.js (не ломаем существующий код).
- Убедись, что package.json валиден JSON (node -e 'JSON.parse(...)' или python3 -c 'import json; json.load(...)').

### Шаг 4: верификация основного пакета не сломана
- node --test 'engine/test/*.test.mjs'
- node --test 'preset/test/*.test.mjs'
- node --test 'test/*.test.mjs'

### Ограничения
Сеть запрещена; ~/.dsh не трогать; DSH не запускать (spike проверяет только пользователь); push не выполнять; основной пакет не менять (только добавить spike/); новые зависимости не добавлять; «Unknown tool» → один перезапуск, затем отчёт.

### Commit
git add -A && git -c user.name=m1kiru -c user.email=m1kiru@github.com commit --author='m1kiru <m1kiru@github.com>' -m 'R0: compatibility spike package for DSH 0.2.3-alpha.3 install test'

### Отчёт ≤20 строк
Файлы spike/; результаты 4 проверок (команды + exit codes); commit sha; что пользователь должен сделать вручную (шаги установки из README).