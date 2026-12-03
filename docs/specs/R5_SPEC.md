# R5: Полный набор настроек omo-slim в карточке DSH

## Объём
Расширить SettingsCard полями верхнего уровня, которые распознаёт `engine/schema.js`. Не менять движок без необходимости. Сохранение карточки остаётся в существующих путях: bundled профиль через `configForms` `scope.mutate(ops, revision)`, custom-профили через их существующий snapshot RPC.

## Новые секции карточки

### Behavior / Поведение
Шесть top-level списков строк в multiline textarea: `disabled_agents`, `disabled_mcps`, `disabled_tools`, `disabled_skills`, `disabled_hooks`, `disabled_commands`. Разделители: запятые и/или переводы строк. Trim, пустые элементы игнорируются. Пустой список трактуется как отсутствие override (для bundled: unset, для custom: поле опускается).

Применение в DSH: `disabled_agents`, `disabled_mcps`, `disabled_tools`, `disabled_skills` доходят до `engine/compile.js`. У инструментов `disabled_tools` добавляет deny-правила, у MCP/skills соответствующие глобальные списки фильтруют агентские назначения; фактическое изменение зависит от наличия таких назначений в конфигурации. `disabled_hooks` передаётся в preset adapter и обрабатывается `hookGating` только для реализованных хуков. `disabled_commands` в compiler engine config не передаётся: слоя применения нет, поле сохраняется без runtime-обещаний. Ограничения подтверждены по текущим compiler adapters, а не только по engine schema.

### Switches / Переключатели
Boolean controls для `setDefaultAgent`, `replaceBuiltinSubagents`, `sessionPresetRouting`, `liveConfigRefresh`, `stripOrchestratorModel`, `compactSidebar`, `sidebarShowHiddenAgents`. Они сохраняются в user layer, но не используются текущим runtime-компилятором DSH. Отсутствующее значение отображается выключенным; исходное `undefined` сохраняется, пока пользователь не меняет переключатель. `tui`, `sidebar`, `autoUpdate` отображаются как «OpenCode only, not applied in DSH» без контрола.

### Тайм-аут
`questionTimeoutMs`: numeric input в миллисекундах, пустое значение означает unset; принимается конечное число ≥ 0, несоответствие блокирует сохранение. Значение сохраняется, но не используется runtime-компилятором DSH.

### Advanced (JSON) / Дополнительно (JSON)
JSON textarea для top-level объектов: `multiplexer`, `interview`, `backgroundJobs`, `fallback`, `council`, `companion`, `acpAgents`, `marketplace`. JSON должен быть валидным объектом; пустое значение означает unset. Невалидный синтаксис, массив или скаляр блокируют сохранение с локализованной ошибкой. `council` применяется через `toEngineConfig` → `compile`; объекты `multiplexer`, `interview`, `backgroundJobs`, `fallback`, `companion`, `acpAgents`, `marketplace` сохраняются как user config и не заявляются как runtime-применяемые в DSH. Для списка JSON-полей inert заметка выводится у известных OpenCode-only объектов. `webfetch`, `tmux` не редактируются.

## Контракт черновика и сохранения
`buildDraft(value, advanced, base)` возвращает существующий `{ preset, roles }` плюс `settings` с точными значениями поддерживаемых списков, boolean-переключателей, `questionTimeoutMs` и JSON-полей. Отсутствующие списки и JSON-объекты рендерятся пустой строкой, отсутствующий timeout — пустой строкой, отсутствующий boolean остаётся `undefined` (переключатель выглядит выключенным, но ничего не пишет). Список хранится в draft как строка для редактирования и нормализуется в массив при сериализации.

`draftToConfig(draft, original, baseline)` сохраняет текущую логику ролей и включает новые top-level поля только когда они отличаются от baseline либо имеют явный override; пустой текст списков/JSON и пустой timeout опускаются. `planUserOps(base, user, draft)` строит только top-level операции вида `{op:'set', path:[key], value}` или `{op:'unset', path:[key]}`. Списки парсятся в массив, JSON парсится до объекта, boolean — boolean, timeout — number. Сравнение с base очищает override через unset. Многоуровневые пути для новых полей запрещены.

Сохранение атомарно: весь список ops отправляется одним `scope.mutate`; существующая revision fence и повтор при конфликте сохраняются. Ошибка JSON/числа блокирует bundled и custom сохранение до исправления. Custom profile serializes through `draftToConfig` как прежде.

## Локали и проверка
Все новые секционные заголовки, поля, hints, inert notices и ошибки есть в `ru` и `en`. Тесты проверяют draft→config→draft round-trip, top-level set/unset и diff, invalid JSON validation, inert labels. Сеть не используется, `~/.dsh` не читается/меняется, DSH не запускается.
