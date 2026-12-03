# R6: конфиг и prompt-файлы OpenCode как низший приоритет

## Объём

DSH-порт читает пользовательский конфиг oh-my-opencode-slim из OpenCode, не
меняя существующую иерархию DSH-источников.

## Источники конфигурации (по убыванию приоритета)

1. `$OH_MY_DSH_SLIM_CONFIG`
2. именованный профиль (`omdsProfiles`)
3. снапшот `profile.json`
4. настройки DSH-плагина (`dsh-omo-slim`)
5. `$DSH_HOME/oh-my-dsh-slim.json`
6. workspace: `.opencode/oh-my-opencode-slim.jsonc`, затем `.json`
7. `$OPENCODE_CONFIG_DIR/oh-my-opencode-slim.jsonc`, затем `.json`
   (по умолчанию `~/.config/opencode`)
8. bundled `preset/defaults.json`

OpenCode-документы читаются как JSONC. Явный DSH/workspace-конфиг всегда
побеждает.

## Prompt-файлы

`promptCandidateDirs` добавляет `<OpenCode config dir>/oh-my-opencode-slim/`
после workspace `.opencode/oh-my-opencode-slim/` и `$DSH_HOME/oh-my-opencode-slim/`.
Семантика `replace`/`append` и лимит 64 KiB не меняются.

## Устойчивость к OpenCode-документу

OpenCode-документ может описывать сущности, которых нет в DSH. Это warn+skip,
не ошибка загрузки:

- `agents.<name>` вне `ROSTER` (например `media-gen`) пропускается с warning
  `agents.<name>`;
- имена council-мест `council.presets.*`, не совпадающие с `alpha`/`beta`/`gamma`,
  пропускаются с warning `council.presets`; распознанные места сохраняются;
- `mcps` с серверами, не объявленными в host-документе, фильтруются с warning
  `<role>.mcps`;
- model-список OpenCode (`[{id, variant}, ...]`) передаётся движку как есть и
  компилируется в `provider/model` + `variant`.

`disabled_hooks`/`disabled_tools` из OpenCode-документа доходят до
`resolvedConfig` без изменений.

## Статус

Эта спецификация superseded by R7: `~/.config/opencode` больше не является
источником конфигурации или prompt-файлов. Актуальный порядок источников,
bundled-перевод и содержимое пакета описаны в `docs/specs/R7_SPEC.md`.

## Проверки

`node --check lib/*.js preset/*.js engine/*.js`, три набора `node --test`,
`git diff --check`. Тесты используют временные HOME/OPENCODE_CONFIG_DIR и не
трогают реальный `~/.config/opencode`.
