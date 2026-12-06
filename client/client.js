// dsh-omo-slim settings card — the browser half of the npm package.
//
// A hand-written ModuleLoader bundle (archive/docs/PLAN-CONFIG-CARD.md §2): no build chain,
// no JSX. React and the UI primitives are host-provided platform seeds; the
// settings namespace is registered by the host half (lib/index.js) with the
// shipped defaults.json as its BASE layer, so the bundled profile is edited as
// the USER layer only — a field written back equal to the base value is unset
// (inherits) rather than stored.
//
// Multi-preset profiles: the card exposes a roster of native agent presets
// (bundled "OMO Slim" + the user's custom profiles) behind the /dsh-omo-slim RPC.
// The dropdown only picks WHICH configuration is being edited; which preset a
// new session actually runs is DSH's own agent-preset picker + default
// setting. The bundled profile writes through the settings namespace (hot,
// conflict-fenced); custom profiles write their config snapshot (profile.json
// beside the native preset directory) through profile-save with a revision
// fence, and creating one first copies the bundled preset under a generated
// stable id (display name only — no id field, no pinyin/translation deps).
window.__ModuleLoader__.load({
  id: 'dsh-omo-slim',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;

    const React = require('react');
    // Host generations rename primitives (0.2 dropped the `16` icon suffix and
    // some glyphs entirely). An unknown name would otherwise be `undefined`,
    // which makes React throw #130 and the whole settings section render empty.
    // Structural components are still checked below; unknown names render nothing.
    const uiPrimitives = require('@deepseek-ai/dsh-client-ui-primitives');
    // ONE sentinel for "absent", because `icon()` below has to tell a real
    // component from the stand-in. Returning a fresh `() => null` per unknown
    // name made every candidate look present, so the fallback chain stopped at
    // its first entry — that is how the advanced toggle lost its chevron on
    // 0.2.1, where every icon now ends in `Outline(Medium|Regular)`.
    const MISSING_PRIMITIVE = () => null;
    const ui = new Proxy(uiPrimitives, {
      get: (target, prop) => (prop in target ? target[prop] : MISSING_PRIMITIVE),
    });

    const NS = 'dsh-omo-slim';
    // Shipped package version, shown in the card header. The browser bundle has
    // no build step or package metadata, so this is a literal; T0 and
    // client-card.test.mjs compare it with package.json so a release bump
    // cannot silently leave the header stale.
    const VERSION = '0.1.0';
    // Delegation roster. The orchestrator is the session's own model (shown
    // read-only above the rows); every listed id below mounts one role tool.
    const UPSTREAM_ROLE_IDS = ['explorer', 'oracle', 'designer', 'fixer', 'observer'];
    const COUNCILLOR_ROLE_IDS = ['councillor-alpha', 'councillor-beta', 'councillor-gamma', 'councillor-delta'];
    // Council's synthesizer has no user-facing enable switch: it is active
    // exactly when at least two councillors are. Never persist its enabled bit.
    const COUNCIL_ROLE_ID = 'council';
    const COUNCIL_ROLE_IDS = [...COUNCILLOR_ROLE_IDS, COUNCIL_ROLE_ID];
    const MIN_COUNCIL_SEATS = 2;
    const ROLE_IDS = [...UPSTREAM_ROLE_IDS, ...COUNCILLOR_ROLE_IDS, COUNCIL_ROLE_ID];
    const DERIVED_ENABLED_ROLES = new Set([COUNCIL_ROLE_ID]);
    const COUNCIL_DESC_KEYS = {
      'councillor-alpha': 'roleCouncillorAlpha',
      'councillor-beta': 'roleCouncillorBeta',
      'councillor-gamma': 'roleCouncillorGamma',
      'councillor-delta': 'roleCouncillorDelta',
      council: 'roleCouncil',
    };
    const EFFORTS = ['none', 'off', 'low', 'medium', 'high', 'max'];

    // Reasoning-effort selection is MODEL-scoped: the host model catalog
    // exposes each model's supported reasoning.efforts (adapter-authoritative
    // — e.g. DeepSeek supports Off/Low/High/Max, no medium). Offering a fixed
    // list regardless of model produced the flash+medium failure, and also
    // hid host levels the preset never listed (e.g. intelalloc xhigh).
    // 'none' (omit reasoningEffort) is always offered where a model is known:
    // it never sends the field, so no model can reject it.
    function findModelEntry(groups, provider, model) {
      const group = (groups ?? []).find((entry) => entry?.id === provider);
      return group?.models?.find((entry) => entry.id === model);
    }

    /** Effort dropdown options for one role row's selected model. */
    function effortOptionsFor(groups, provider, model) {
      const entry = findModelEntry(groups, provider, model);
      if (entry === undefined) {
        // Model unknown (catalog loading/error, or a configured value outside
        // the catalog): fall back to the fixed list — behavior unchanged.
        return EFFORTS.map((id) => ({ value: id, label: id }));
      }
      const efforts = entry.reasoning?.efforts;
      if (!Array.isArray(efforts) || efforts.length === 0) {
        // Known model without declared effort control: only 'none' — let the
        // model use its own default instead of sending an unverifiable level.
        return [{ value: 'none', label: 'none' }];
      }
      // 'none' stays FIRST (same placement the fixed list had); the model's
      // own levels follow in the catalog's order.
      const options = efforts.some((effort) => effort.id === 'none')
        ? []
        : [{ value: 'none', label: 'none' }];
      for (const effort of efforts) {
        options.push({
          value: effort.id,
          label: typeof effort.name === 'string' && effort.name.length > 0 ? effort.name : effort.id,
        });
      }
      return options;
    }

    /**
     * Display label for one effort option.
     *
     * The plugin's `none` token means "do not specify": the request keeps the
     * session-resolved level, or the adapter default when the session has none.
     * Rendering the raw token made it read like a model level (`off` is the
     * level that actually disables thinking), so the dropdown names the
     * behaviour instead. `off` is the adapter's explicit "no reasoning" level
     * and reads as such. Other adapter-declared levels keep the catalog label.
     */
    function effortLabel(option, t) {
      if (option?.value === 'none') return t('effortInherit');
      if (option?.value === 'off') return t('effortOff');
      return option?.label;
    }

    /**
     * The value the effort select must display.
     *
     * `undefined` and `none` are the same runtime state ("send no level"), so an
     * unset role must SELECT the follow-session option rather than falling
     * through to the placeholder — otherwise the control shows "Select…" while
     * the configuration is simply "unspecified" (the issue-#9 failure mode).
     * A stored level the selected model does not declare selects the disabled
     * placeholder, and the error line names the level.
     */
    function effortSelectValue(role, effortBad) {
      return effortBad ? '' : (role?.effort ?? 'none');
    }

    /**
     * Whether a role carries its own model route. A route is both halves or
     * neither (issue #11); the same predicate decides display, persistence and
     * which spawn-time controls still apply.
     */
    function roleRouted(role) {
      return typeof role?.provider === 'string' && role.provider !== ''
        && typeof role?.model === 'string' && role.model !== '';
    }

    /**
     * The explanatory line under an effort control set to `none`.
     *
     * `none` means "send no level", and the outcome depends on the route: an
     * inherited route keeps the session's effort (the host merges the parent's
     * resolved level into the child), while a pinned route makes the host drop
     * that inherited level, leaving the model's own default. Only the
     * inheriting case follows the session, so the line must say which one
     * applies instead of claiming both.
     * @returns a locale key, or undefined when the effort is not `none`.
     */
    function effortHintKey(role) {
      if (role?.effort !== 'none') return undefined;
      return roleRouted(role) ? 'effortModelDefaultHint' : 'effortFollowHint';
    }

    /**
     * The role patch applied when the model dropdown changes.
     *
     * Choosing "inherit" is the default coupling: the role's own effort AND
     * output-token cap are cleared in the SAME edit, so "follow the model"
     * cannot leave a stale route-bound value behind for the next session's
     * main model. The user can pin them again afterwards. Picking a concrete
     * model keeps whatever the row already has.
     */
    function roleModelPatch(provider, model) {
      const routed = typeof provider === 'string' && provider !== ''
        && typeof model === 'string' && model !== '';
      return routed
        ? { provider, model }
        : { provider: undefined, model: undefined, effort: 'none', maxTokens: undefined };
    }

    /**
    * Whether an explicitly configured effort cannot be taken by the selected
    * model (per the catalog). Unknown models never mismatch (the fixed-list
    * fallback applies); undefined/''/'none' never mismatch.
    */
    function effortMismatch(effort, groups, provider, model) {
      if (effort === undefined || effort === null || effort === '' || effort === 'none') return false;
      if (findModelEntry(groups, provider, model) === undefined) return false;
      return !effortOptionsFor(groups, provider, model).some((option) => option.value === effort);
    }

    /**
     * Whether a role's stored effort must block saving and render the error.
     *
     * A switched-off role is never dispatched, so its effort cannot fail at
     * dispatch and must not gate the card: observer ships disabled with
     * effort "high", and a model without that level would otherwise lock every
     * save — including the roles the user is actually editing.
     */
    function effortGatesSave(role, groups) {
      return role?.enabled !== false
        && effortMismatch(role?.effort, groups, role?.provider, role?.model);
    }

    // Fields the card manages on the preset layer (inherit-or-override vs the
    // base) and on the advanced layer (user-only; no shipped default).
    const PRESET_FIELDS = ['enabled', 'provider', 'model', 'effort', 'mcps'];
    const ADVANCED_FIELDS = ['maxTokens', 'temperature'];
    // String-valued advanced fields (no numeric parsing, no shipped base).
    const ADVANCED_TEXT_FIELDS = ['personaAppend'];
    const PERSONA_APPEND_MAX = 8000;
    const SETTINGS_LIST_FIELDS = ['disabled_agents', 'disabled_mcps', 'disabled_tools', 'disabled_skills', 'disabled_hooks', 'disabled_commands'];
    const SETTINGS_BOOLEAN_FIELDS = ['setDefaultAgent', 'replaceBuiltinSubagents', 'sessionPresetRouting', 'liveConfigRefresh', 'stripOrchestratorModel', 'compactSidebar', 'sidebarShowHiddenAgents'];
    const SETTINGS_INERT_SWITCHES = ['tui', 'sidebar', 'autoUpdate'];
    const SETTINGS_JSON_FIELDS = ['multiplexer', 'interview', 'backgroundJobs', 'fallback', 'council', 'companion', 'acpAgents', 'marketplace'];
    const SETTINGS_INERT_JSON = new Set(['multiplexer', 'interview', 'backgroundJobs', 'fallback', 'companion', 'acpAgents', 'marketplace']);

    /** Multiline/line text -> trimmed, de-duplicated string list (empty entries dropped). */
    function parseStringList(raw) {
      if (Array.isArray(raw)) return raw.filter((entry) => typeof entry === 'string' && entry.trim() !== '').map((entry) => entry.trim());
      if (typeof raw !== 'string') return [];
      return [...new Set(raw.split(/[\n,]+/).map((entry) => entry.trim()).filter((entry) => entry !== ''))];
    }

    /** A stored list -> the text shown in its textarea (absent reads as empty). */
    function stringListText(value) {
      return Array.isArray(value) ? value.join(', ') : '';
    }

    /** A stored JSON object -> the pretty text shown in its textarea. */
    function jsonFieldText(value) {
      if (value === undefined || value === null) return '';
      try {
        return JSON.stringify(value, null, 2);
      } catch {
        return '';
      }
    }

    /**
     * Parse one JSON textarea.
     * @returns {{ok: true, value: object|undefined} | {ok: false}}
     * An empty box means "inherit" (undefined); a non-empty value must be a
     * plain object, because every declared field is an object in the schema.
     */
    function parseJsonField(raw) {
      if (raw === undefined || raw === null || String(raw).trim() === '') return { ok: true, value: undefined };
      let parsed;
      try {
        parsed = JSON.parse(String(raw));
      } catch {
        return { ok: false };
      }
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false };
      return { ok: true, value: parsed };
    }

    /** Validate the ms timeout box: empty = inherit, otherwise a finite number >= 0. */
    function parseQuestionTimeout(raw) {
      if (raw === undefined || raw === null || String(raw).trim() === '') return { ok: true, value: undefined };
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 0) return { ok: false };
      return { ok: true, value: n };
    }

    function settingsDraft(value, base) {
      const lists = {};
      for (const field of SETTINGS_LIST_FIELDS) lists[field] = stringListText(value?.[field] ?? base?.[field]);
      const booleans = {};
      for (const field of SETTINGS_BOOLEAN_FIELDS) {
        const stored = value?.[field] ?? base?.[field];
        // Absent means "not overridden"; the switch renders OFF for it. Keeping
        // it undefined (not false) is what lets the planner leave a clean user
        // layer alone on an unrelated save.
        booleans[field] = typeof stored === 'boolean' ? stored : undefined;
      }
      const json = {};
      for (const field of SETTINGS_JSON_FIELDS) json[field] = jsonFieldText(value?.[field] ?? base?.[field]);
      const timeout = value?.questionTimeoutMs ?? base?.questionTimeoutMs;
      return {
        lists,
        booleans,
        questionTimeoutMs: typeof timeout === 'number' ? String(timeout) : '',
        json,
      };
    }

    /** Whether any new top-level setting holds a staged (invalid) value. */
    function settingsDraftInvalid(settings) {
      if (settings === undefined) return false;
      if (parseQuestionTimeout(settings.questionTimeoutMs).ok === false) return true;
      return SETTINGS_JSON_FIELDS.some((field) => parseJsonField(settings.json?.[field]).ok === false);
    }

    // The host rejects these too; the card must not stage them in the first place.
    const personaAppendInvalid = (value) =>
      typeof value === 'string' && (value.length > PERSONA_APPEND_MAX || value.includes('{{'));

    /**
     * Warning keys for the Council group, derived from the draft.
     * - one seat: needs a second seat to be a council at all;
     * - >= 2 seats with an inherited route: the seats fall back to the
     *   session's model, so the council may be a repeat sample (this is the
     *   default path — no provider/model is shipped — and the explicit-route
     *   comparison alone used to stay silent about it);
     * - >= 2 seats, all explicit and identical: same repeat-sample warning.
     */
    function councilWarningKeys(draft) {
      const seats = COUNCILLOR_ROLE_IDS.filter((roleId) => {
        const role = draft.roles?.[roleId];
        return role !== undefined && role.enabled !== false;
      });
      const keys = [];
      if (seats.length === 1) keys.push('councilNeedsSeats');
      if (seats.length >= MIN_COUNCIL_SEATS) {
        // "Repeat sample" needs BOTH axes to be identical. Three seats on one
        // model with three different seat prompts are still correlated samples,
        // but they are not the same question asked three times — and the plain
        // warning said exactly that, which made it fire on every default
        // configuration once roles began inheriting the session model.
        const prompts = seats.map((roleId) => String(draft.roles[roleId].personaAppend ?? '').trim());
        const distinctPrompts = prompts.every((prompt) => prompt !== '') && new Set(prompts).size === seats.length;
        const inherited = seats.filter((roleId) => !draft.roles[roleId].provider || !draft.roles[roleId].model);
        if (inherited.length > 0) keys.push(distinctPrompts ? 'councilInheritedModelsDistinct' : 'councilInheritedModels');
        else if (new Set(seats.map((roleId) => `${draft.roles[roleId].provider}/${draft.roles[roleId].model}`)).size === 1) {
          keys.push(distinctPrompts ? 'councilSameModelDistinct' : 'councilSameModel');
        }
      }
      return keys;
    }

    // Profile management lives behind the /dsh-omo-slim RPC (registered by the seeder
    // host half). The card never writes a native preset directory itself — no
    // id field, no path, just the display name the user types.
    const BUNDLED_PROFILE_ID = 'dsh-omo-slim';
    const BUNDLED_PROFILE_NAME = 'OMO Slim';
    const NEW_PROFILE_SENTINEL = '__new__';
    // Preset options share the dropdown with profiles without colliding with a
    // profile id, which is always `dsh-omo-slim` or `profile-*`.
    const PRESET_OPTION_PREFIX = '__preset__:';
    function presetOptionValue(presetName) {
      return PRESET_OPTION_PREFIX + presetName;
    }
    function presetNameFromOption(value) {
      return typeof value === 'string' && value.startsWith(PRESET_OPTION_PREFIX)
        ? value.slice(PRESET_OPTION_PREFIX.length)
        : undefined;
    }
    /** Whether a dropdown value names the bundled profile's preset choice. */
    function isPresetSelection(value) {
      return value === '' || presetNameFromOption(value) !== undefined;
    }
    const PROFILE_RPC_PATH = '/dsh-omo-slim';
    const PROFILE_RPC_METHODS = Object.freeze({
      list: 'profile-list',
      create: 'profile-create',
      save: 'profile-save',
      setDefault: 'profile-set-default',
      migrate: 'profile-migrate',
      delete: 'profile-delete',
    });

    const REQUIRED_PRIMITIVES = ['Button', 'Input', 'Modal', 'Toast'];
    // Icon names differ across host generations (0.2 primitives dropped the
    // `16` suffix). Icons are cosmetic: resolve the first available name and
    // render nothing when the host ships none of them, instead of disabling
    // the whole card over a missing glyph.
    const ICON_CHECK = ['IconCheckOutline16', 'IconCheckOutlineMedium', 'IconCheckOutline', 'IconCheckOutlineRegular'];
    const ICON_WARNING = ['IconWarningOutline16', 'IconWarningOutlineMedium', 'IconWarningOutline', 'IconWarningOutlineRegular'];
    const ICON_CHEVRON = ['IconChevronDownOutline14', 'IconChevronDownOutlineMedium', 'IconChevronDownOutline', 'IconChevronDownOutlineRegular'];
    function icon(mod, names) {
      for (const name of names) {
        const candidate = mod?.[name];
        // The proxy answers every unknown name with MISSING_PRIMITIVE, so the
        // sentinel — not `undefined` — is what a missing glyph looks like here.
        if (candidate !== undefined && candidate !== null && candidate !== MISSING_PRIMITIVE) return candidate;
      }
      return null;
    }
    function renderIcon(mod, names, props) {
      const component = icon(mod, names);
      return component === null ? null : React.createElement(component, props);
    }
    // Stable fallbacks for the settings snapshot fields: each render must NOT
    // mint a new object for values used in effect dependencies (a fresh {}
    // per render would refire the roster-load effect forever).
    const EMPTY_BASE = Object.freeze({});
    const EMPTY_EFFECTIVE = Object.freeze({});
    const EMPTY_USER = Object.freeze({});
    const EMPTY_SERVERS = Object.freeze({});
    const EMPTY_ROLE = Object.freeze({});

    function missingPrimitives(mod, required = REQUIRED_PRIMITIVES) {
      return required.filter((name) => mod[name] === undefined);
    }

    // ---------------------------------------------------------------- locale
    const ru = {
      desc: 'Настройки делегирования задач специализированным субагентам.',
      orchestratorNote: 'Оркестратор — основная модель сессии: выберите её в списке моделей рядом с полем ввода; модели по умолчанию задаются в Настройки → Модели. Роли без собственной модели или уровня рассуждений наследуют их. Если модель не поддерживает заданный уровень, при делегировании используется уровень сессии.',
      enabled: 'Включено',
      model: 'Модель',
      modelInherit: 'Наследовать модель сессии',
      effort: 'Уровень рассуждений',
      effortInherit: 'Наследовать настройки сессии',
      effortOff: 'Отключить рассуждения',
      effortFollowHint: 'Использует текущий уровень рассуждений основного диалога. Изменение уровня повлияет на следующее делегирование без создания новой сессии.',
      effortModelDefaultHint: 'Использует уровень рассуждений по умолчанию для этой модели.',
      effortPlaceholder: 'Выберите…',
      advanced: 'Дополнительно',
      advancedWarn: 'Не меняйте значения без необходимости: это может изменить поведение плагина.',
      maxTokens: 'Максимум токенов',
      maxTokensFollowHint: 'При наследовании модели лимит вывода задаёт основной диалог. Для закреплённой модели пустое поле означает её собственный лимит по умолчанию.',
      maxTokensEmptyHint: 'Пусто: использовать лимит модели по умолчанию. Заполняйте поле, только если нужно ограничить длину ответа.',
      temperature: 'Температура',
      observerLocked: 'В этой версии роль заблокирована. Пересмотрите ограничение, когда upstream добавит передачу вложений субагентам (deepseek-harness #4297).',
      save: 'Сохранить',
      saving: 'Сохранение…',
      saved: 'Сохранено',
      dirty: 'Есть несохранённые изменения',
      reset: 'Сбросить настройки',
      resetConfirm: 'Сбросить настройки?',
      resetDone: 'Настройки сброшены',
      effectiveHint: 'Модель, уровень рассуждений и температура применяются к текущей сессии сразу после сохранения. Лимит токенов и включение ролей действуют для новых сессий.',
      readOnly: 'Это подключение доступно только для чтения. Здесь нельзя менять настройки.',
      modelsLoading: 'Загрузка списка моделей…',
      modelsEmpty: 'Модели не найдены. Сначала добавьте провайдера в Настройки → Модели.',
      modelsError: 'Список моделей недоступен: хост или сессия не предоставляют данные. Настроенные модели по-прежнему можно просматривать и сохранять.',
      currentValueTag: 'Текущее значение',
      invalidMaxTokens: 'Укажите положительное целое число',
      invalidTemperature: 'Значение должно быть от 0 до 2',
      effortMismatch: 'Модель не поддерживает уровень рассуждений «{effort}». Выберите другой уровень из списка.',
      orchestratorGroup: 'Основная модель оркестратора',
      orchestratorModelHostDefault: 'Модель по умолчанию на хосте (может отличаться от модели этой сессии)',
      orchestratorModelInherited: 'Наследовать модель сессии (текущую модель можно посмотреть у поля ввода)',
      mcps: 'MCP-серверы',
      mcpsHint: 'MCP-серверы, доступные этой роли. Выберите их из определённых ниже серверов.',
      roleOracle: 'Архитектура, сложные задачи и проверка кода (только чтение)',
      roleDesigner: 'UI/UX и визуальная реализация (доступ на запись)',
      roleFixer: 'Реализация, исправления и рефакторинг кода (доступ на запись)',
      roleExplorer: 'Поиск по кодовой базе и исследование (только чтение)',
      roleObserver: 'Визуальный анализ (роль заблокирована в этой версии)',
      roleCouncillorAlpha: 'Место в совете: альфа (проверка, только чтение)',
      roleCouncillorBeta: 'Место в совете: бета (проверка, только чтение)',
      roleCouncillorGamma: 'Место в совете: гамма (проверка, только чтение)',
      roleCouncillorDelta: 'Место в совете: дельта (проверка, только чтение)',
      roleCouncil: 'Синтезатор совета (без инструментов, объединяет ответы участников)',
      councilGroup: 'Совет',
      councilOn: 'Активен: {seats}',
      councilOff: 'Выключен: нужно не менее двух участников',
      councilAutoOn: 'Включается автоматически при активации участников',
      councilAutoOff: 'Для включения нужны не менее двух участников',
      councilNeedsSeats: 'Для работы совета нужны не менее двух участников. Один включённый участник работает как обычный делегированный агент только для чтения.',
      councilInheritedModels: 'Для некоторых участников модель не задана: они наследуют модель сессии. Если так настроены все участники, это повторные выборки одной модели.',
      councilSameModel: 'Назначьте участникам разные модели: одинаковые модели дают лишь повторные выборки.',
      councilInheritedModelsDistinct: 'Некоторые участники наследуют модель сессии. Их подсказки задают разные ракурсы, но ответы одной модели остаются взаимосвязанными.',
      councilSameModelDistinct: 'Подсказки участников задают разные ракурсы, но ответы одной модели остаются взаимосвязанными. Для проверки несколькими моделями назначьте разные модели.',
      personaAppend: 'Дополнение к подсказке участника',
      personaAppendHint: 'Оставьте поле пустым, чтобы основная модель назначала участникам ракурсы для каждой задачи. Текст в этом поле закрепляет ракурс, например: «Особое внимание уделить параллелизму и восстановлению после сбоев».',
      councilPrompt: 'Дополнение к подсказке синтезатора',
      councilPromptHint: 'Например: сначала перечисли разногласия, затем сформулируй вывод.',
      personaAppendInvalid: 'Подсказка не должна содержать {{...}} и не может быть длиннее 8000 символов.',
      profile: 'Настройки делегирования',
      bundledProfile: 'OMO Slim',
      presetOption: 'OMO Slim: {preset}',
      noPreset: 'OMO Slim - По умолчанию для новых сессий',
      newProfile: 'Новый профиль',
      newProfileHint: 'Измените настройки ниже и не забудьте сохранить.',
      draft: 'Черновик',
      newSessionDefault: 'По умолчанию для новых сессий',
      setNewSessionDefault: 'Использовать по умолчанию для новых сессий',
      selectionHint: 'Здесь редактируются настройки, а не текущая сессия. Пресет для новой сессии выбирается в списке пресетов агента.',
      draftNote: 'Редактируется новый профиль. Имя можно будет задать при сохранении.',
      nameTitle: 'Название профиля',
      nameDescription: 'Укажите только отображаемое имя. Идентификатор профиля создаётся автоматически и не меняется.',
      displayName: 'Отображаемое имя',
      nameRequired: 'Введите отображаемое имя.',
      nameTooLong: 'Имя не должно превышать 64 символа.',
      nameConflict: 'Профиль с таким именем уже существует. Выберите другое имя.',
      create: 'Создать и сохранить',
      cancel: 'Отмена',
      discard: 'Отменить изменения',
      saveAndSwitch: 'Сохранить и переключить',
      switchTitle: 'Есть несохранённые изменения',
      switchDescription: 'При переключении текущие изменения будут закрыты. Сначала сохранить их?',
      profileUnavailable: 'Хост не предоставляет API профилей. Сохранение пользовательских профилей пока недоступно.',
      profileListFailed: 'Не удалось получить список профилей.',
      profileMigrationNeeded: 'Этот профиль использует старое поле persona из DSH 0.1.5 и не загрузится на новом хосте. Перенос обновит agent.cordis.yml и сохранит резервную копию.',
      profileMigrate: 'Перенести',
      profileMigrated: 'Профиль перенесён',
      profileMigrateFailed: 'Не удалось перенести профиль. Проверьте журнал хоста и повторите попытку.',
      profileSaveFailed: 'Не удалось сохранить профиль. Ваши изменения остались в редакторе.',
      profileConflict: 'Сохранение отклонено: профиль мог измениться в другом окне или значение не было принято. Загружены последние настройки. Попробуйте сохранить ещё раз.',
      profileDefaultFailed: 'Не удалось изменить профиль по умолчанию для новых сессий. Повторите попытку.',
      defaultSet: 'Профиль установлен по умолчанию для новых сессий',
      deleteProfile: 'Удалить',
      deleteProfileTitle: 'Удаление профиля',
      deleteProfileDescription: 'Это действие нельзя отменить. Уже запущенные сессии продолжат работу. При повторном открытии сессии с этим профилем будет использован текущий профиль по умолчанию для новых сессий.',
      deleteProfileConfirm: 'Подтвердить удаление',
      deleteProfileDone: 'Профиль удалён',
      deleteProfileFailed: 'Не удалось удалить профиль. Повторите попытку.',
      deleteProfileNotFound: 'Профиль больше не существует. Возможно, его удалили в другом окне.',
      deleteProfileIsDefault: 'Это профиль по умолчанию для новых сессий. Сначала назначьте другой профиль.',
      deleteProfileDirty: 'В профиле есть несохранённые изменения. При удалении они тоже будут потеряны.',
      settingsBehavior: 'Поведение',
      settingsBehaviorHint: 'Списки исключений верхнего уровня. Разделяйте элементы запятыми или переводами строк; пустое поле означает значение по умолчанию.',
      settings_disabled_agents: 'Отключённые агенты',
      settings_disabled_mcps: 'Отключённые MCP-серверы',
      settings_disabled_tools: 'Отключённые инструменты',
      settings_disabled_skills: 'Отключённые навыки',
      settings_disabled_hooks: 'Отключённые хуки',
      settingsHooksHint: 'В DSH действуют только реализованные хуки; неизвестные имена и hooks без DSH-эквивалента остаются неактивными.',
      settings_disabled_commands: 'Отключённые команды',
      settingsCommandsHint: 'В DSH пока нет слоя управления этими upstream-командами: список сохраняется, но не применяется.',
      settingsSwitches: 'Переключатели',
      settingsSwitchesHint: 'Булевы параметры сохраняются в конфигурации; текущая среда DSH не использует их в runtime.',
      settings_setDefaultAgent: 'Назначать агента по умолчанию',
      settings_replaceBuiltinSubagents: 'Заменять встроенных субагентов',
      settings_sessionPresetRouting: 'Маршрутизация пресета по сессии',
      settings_liveConfigRefresh: 'Обновлять конфигурацию на лету',
      settings_stripOrchestratorModel: 'Убирать модель оркестратора',
      settings_compactSidebar: 'Компактная боковая панель',
      settings_sidebarShowHiddenAgents: 'Показывать скрытых агентов',
      settings_tui: 'TUI',
      settings_sidebar: 'Боковая панель',
      settings_autoUpdate: 'Автообновление',
      inertOpenCodeOnly: 'Только OpenCode, в DSH не применяется',
      settingsNumeric: 'Числовые параметры',
      settings_questionTimeoutMs: 'Тайм-аут вопроса, мс',
      settingsQuestionTimeoutHint: 'Пустое поле означает значение по умолчанию. Допустимо конечное число не меньше нуля. Значение сохраняется, но runtime DSH его не применяет.',
      settingsTimeoutInvalid: 'Укажите неотрицательное число миллисекунд или оставьте поле пустым.',
      settingsJson: 'Дополнительно (JSON)',
      settingsJsonHint: 'Объекты JSON верхнего уровня. Пустое поле означает значение по умолчанию; невалидный JSON блокирует сохранение.',
      settings_multiplexer: 'Multiplexer',
      settings_interview: 'Interview',
      settings_backgroundJobs: 'Фоновые задачи',
      settings_fallback: 'Fallback',
      settings_council: 'Совет',
      settingsCouncilHint: 'Список мест совета применяется, если он соответствует включённым участникам; при меньшем числе мест council не монтируется.',
      settings_companion: 'Companion',
      settings_acpAgents: 'ACP-агенты',
      settings_marketplace: 'Marketplace',
      settingsJsonInvalid: 'Невалидный JSON: ожидается объект.',
    };
    const en = {
      desc: 'Expert-role subagent delegation preset and settings.',
      orchestratorNote: 'The orchestrator is the session\u2019s main model: change it in the composer\u2019s model picker; defaults live in Settings \u2192 Models. Roles without their own model or level follow it; a fixed level the model does not offer falls back to the session\u2019s level.',
      enabled: 'Enabled',
      model: 'Model',
      modelInherit: 'Inherit session model (follows the main model)',
      effort: 'Reasoning effort',
      effortInherit: 'Follow session (unspecified)',
      effortOff: 'Thinking off',
      effortFollowHint: 'Uses the main conversation\u2019s current effort; a later change applies to the next delegation, no new session needed.',
      effortModelDefaultHint: 'Uses the model\u2019s own default effort.',
      effortPlaceholder: 'Select\u2026',
      advanced: 'Advanced',
      advancedWarn: 'Avoid changing these defaults; they can alter plugin behavior.',
      maxTokens: 'Max tokens',
      maxTokensFollowHint: 'With an inherited model the main conversation decides the output cap; a pinned model uses the model default when left empty.',
      maxTokensEmptyHint: 'Empty = the model\u2019s own default output cap; fill this only to bound the output.',
      temperature: 'Temperature',
      observerLocked: 'Locked in this version: re-evaluate once upstream forwards attachments into delegated subagents (deepseek-harness #4297).',
      save: 'Save',
      saving: 'Saving\u2026',
      saved: 'Saved',
      dirty: 'Unsaved changes',
      reset: 'Reset to defaults',
      resetConfirm: 'Reset to defaults?',
      resetDone: 'Reset to defaults',
      effectiveHint: 'Model, effort and temperature apply to the current session immediately after saving; token budget and role toggles apply to new sessions.',
      readOnly: 'This connection is read-only; configuration cannot be edited here.',
      modelsLoading: 'Loading model catalog\u2026',
      modelsEmpty: 'No models found: import a provider under Settings \u2192 Models first.',
      modelsError: 'Model catalog unavailable (this session/host exposes no enumeration); configured model values still render and save.',
      currentValueTag: 'Current',
      invalidMaxTokens: 'Must be a positive integer',
      invalidTemperature: 'Must be between 0 and 2',
      effortMismatch: 'This model does not support the reasoning effort "{effort}": pick another level from the list.',
      orchestratorGroup: 'Orchestrator model',
      orchestratorModelHostDefault: 'Host deployment default (may differ from this session)',
      orchestratorModelInherited: 'Inherits the session model (check the composer picker)',
      mcps: 'MCP servers',
      mcpsHint: 'MCP servers available to this role, selected from the definitions below.',
      roleOracle: 'Architecture / hard problems / code review (read-only)',
      roleDesigner: 'UI/UX and visual implementation (writable)',
      roleFixer: 'Code implementation, fixes, and refactoring (writable)',
      roleExplorer: 'Codebase scan and research (read-only)',
      roleObserver: 'Vision analysis (locked this release)',
      roleCouncillorAlpha: 'Council seat alpha (read-only review)',
      roleCouncillorBeta: 'Council seat beta (read-only review)',
      roleCouncillorGamma: 'Council seat gamma (read-only review)',
      roleCouncillorDelta: 'Council seat delta (read-only review)',
      roleCouncil: 'Council synthesizer (no tools, merges the seats)',
      councilGroup: 'Council',
      councilOn: 'Active: {seats}',
      councilOff: 'Off (needs at least 2 seats)',
      councilAutoOn: 'Auto-enabled by the seats',
      councilAutoOff: 'Needs at least 2 seats',
      councilNeedsSeats: 'A council needs at least 2 seats; a single enabled seat runs as an ordinary read-only delegation.',
      councilInheritedModels: 'Some seats inherit the session model (no provider/model set); if every seat inherits, the council becomes a repeat sample of one model.',
      councilSameModel: 'Give the seats different models: identical models make the council a repeat sample.',
      councilInheritedModelsDistinct: 'Some seats inherit the session model. Their seat prompts differ, so the angles do — but samples from one model stay correlated.',
      councilSameModelDistinct: 'The seat prompts differ, so the angles do; samples from one model still stay correlated. Pick different models for a true multi-model review.',
      personaAppend: 'Seat prompt (appended)',
      personaAppendHint: 'Empty: the main model assigns each seat a focus per task; a value here fixes the angle. e.g. Focus on concurrency and failure recovery.',
      councilPrompt: 'Synthesis prompt (appended)',
      councilPromptHint: 'e.g. List the disagreements first, then the verdict.',
      personaAppendInvalid: 'Prompt must not contain {{...}} and must stay under 8000 characters.',
      profile: 'Delegation configuration',
      bundledProfile: 'OMO Slim',
      presetOption: 'OMO Slim: {preset}',
      noPreset: 'OMO Slim - Default for new sessions',
      newProfile: 'New configuration',
      newProfileHint: 'edit right below, then save',
      draft: 'Draft',
      newSessionDefault: 'Default for new sessions',
      setNewSessionDefault: 'Set as default for new sessions',
      selectionHint: 'This only edits a configuration; it does not switch the current session. Which preset a new session uses is the Agent preset picker\u2019s decision.',
      draftNote: 'Editing an unsaved new profile; it is named on save',
      nameTitle: 'Name configuration',
      nameDescription: 'Enter a display name only. The configuration ID is generated automatically and never changes.',
      displayName: 'Display name',
      nameRequired: 'Enter a display name.',
      nameTooLong: 'Display name must be 64 characters or fewer.',
      nameConflict: 'That display name already exists. Choose another.',
      create: 'Create and save',
      cancel: 'Cancel',
      discard: 'Discard changes',
      saveAndSwitch: 'Save and switch',
      switchTitle: 'Unsaved changes',
      switchDescription: 'Switching configurations will leave the current edits. Save them first?',
      profileUnavailable: 'This host does not provide the profile API; custom configurations cannot be saved yet.',
      profileListFailed: 'Failed to read the configuration list.',
      profileMigrationNeeded: 'This configuration predates the DSH 0.1.5 persona field and would not load on the new host. Migrating rewrites agent.cordis.yml and keeps a backup.',
      profileMigrate: 'Migrate',
      profileMigrated: 'Configuration migrated',
      profileMigrateFailed: 'Migration failed; check the host log and retry.',
      profileSaveFailed: 'Could not save the configuration. Your edits are still here.',
      profileConflict: 'The save was rejected: the configuration may have changed in another window, or a value was refused. The latest configuration has been reloaded \u2014 try saving again.',
      profileDefaultFailed: 'Could not change the new-session default. Try again.',
      defaultSet: 'Default for new sessions set',
      deleteProfile: 'Delete',
      deleteProfileTitle: 'Delete configuration',
      deleteProfileDescription: 'This cannot be undone. Sessions already running keep working; reopening a session created with this configuration falls back to the current new-session default.',
      deleteProfileConfirm: 'Delete',
      deleteProfileDone: 'Configuration deleted',
      deleteProfileFailed: 'Could not delete the configuration. Try again.',
      deleteProfileNotFound: 'That configuration no longer exists; another window may have deleted it.',
      deleteProfileIsDefault: 'This is the new-session default. Set another configuration as the default first.',
      deleteProfileDirty: 'This configuration has unsaved edits; deleting also discards them.',
      settingsBehavior: 'Behavior',
      settingsBehaviorHint: 'Top-level exclusion lists. Separate items with commas or line breaks; an empty field means the default.',
      settings_disabled_agents: 'Disabled agents',
      settings_disabled_mcps: 'Disabled MCP servers',
      settings_disabled_tools: 'Disabled tools',
      settings_disabled_skills: 'Disabled skills',
      settings_disabled_hooks: 'Disabled hooks',
      settingsHooksHint: 'Only hooks with a DSH implementation take effect; unknown names and hooks without a DSH equivalent stay inactive.',
      settings_disabled_commands: 'Disabled commands',
      settingsCommandsHint: 'DSH has no control layer for these upstream commands yet: the list is saved, not applied.',
      settingsSwitches: 'Switches',
      settingsSwitchesHint: 'Top-level boolean options. They are saved to the configuration; the DSH runtime does not currently act on them.',
      settings_setDefaultAgent: 'Set the default agent',
      settings_replaceBuiltinSubagents: 'Replace built-in subagents',
      settings_sessionPresetRouting: 'Session preset routing',
      settings_liveConfigRefresh: 'Refresh configuration live',
      settings_stripOrchestratorModel: 'Strip orchestrator model',
      settings_compactSidebar: 'Compact sidebar',
      settings_sidebarShowHiddenAgents: 'Show hidden agents in sidebar',
      settings_tui: 'TUI',
      settings_sidebar: 'Sidebar',
      settings_autoUpdate: 'Automatic updates',
      inertOpenCodeOnly: 'OpenCode only, not applied in DSH',
      settingsNumeric: 'Numeric settings',
      settings_questionTimeoutMs: 'Question timeout, ms',
      settingsQuestionTimeoutHint: 'Empty uses the default. Enter a finite number greater than or equal to zero. Saved to the configuration; not applied by the DSH runtime.',
      settingsTimeoutInvalid: 'Enter a non-negative timeout in milliseconds, or leave the field empty.',
      settingsJson: 'Advanced (JSON)',
      settingsJsonHint: 'Top-level JSON objects. Empty uses the default; invalid JSON blocks saving.',
      settings_multiplexer: 'Multiplexer',
      settings_interview: 'Interview',
      settings_backgroundJobs: 'Background jobs',
      settings_fallback: 'Fallback',
      settings_council: 'Council',
      settingsCouncilHint: 'The seat list applies while it matches the enabled seats; with fewer than two seats the council does not mount.',
      settings_companion: 'Companion',
      settings_acpAgents: 'ACP agents',
      settings_marketplace: 'Marketplace',
      settingsJsonInvalid: 'Invalid JSON: an object is required.',
    };

    // ------------------------------------------------------------- utilities
    function getPath(obj, path) {
      let cursor = obj;
      for (const key of path) {
        if (cursor === undefined || cursor === null || typeof cursor !== 'object') return undefined;
        cursor = cursor[key];
      }
      return cursor;
    }

    function deepEqualJson(a, b) {
      return JSON.stringify(a) === JSON.stringify(b);
    }

    function cloneJson(value) {
      return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
    }

    function parseAdvancedNumber(raw, kind) {
      if (raw === undefined || raw === null || String(raw).trim() === '') return undefined;
      const n = Number(raw);
      if (kind === 'maxTokens') return Number.isSafeInteger(n) && n >= 1 ? n : null; // null = invalid
      return Number.isFinite(n) && n >= 0 && n <= 2 ? n : null;
    }

    /**
     * Effective role face the card edits, from the resolved namespace value.
     *
     * `base` (the shipped/factory document) fills fields the user's document
     * does not carry. Without that fallback a role added in a later release
     * renders as `enabled: true` for every existing settings document, and the
     * first unrelated save writes that bit — silently enabling the new role.
     */
    function buildDraft(value, advanced, base) {
      const presetName = value?.preset ?? base?.preset ?? 'my-dsh-slim-default';
      const basePreset = base?.presets?.[presetName] ?? {};
      // Profile overlays are resolved against `base`, but the bundled profile's
      // `value` may be the only place with declarations. Either source counts
      // as declared; a name in neither is not selectable.
      const declaredServers = {
        ...Object.fromEntries((base?.mcpNames ?? []).map((name) => [name, true])),
        ...(value?.mcpServers ?? base?.mcpServers ?? {}),
      };
      const roles = {};
      for (const roleId of ROLE_IDS) {
        const presetRole = value?.presets?.[presetName]?.[roleId] ?? {};
        const baseRole = basePreset[roleId] ?? {};
        const adv = advanced?.roles?.[roleId] ?? base?.advanced?.roles?.[roleId] ?? {};
        // A route is provider AND model, or neither (issue #11). A half route
        // is unreachable — never pair one provider's id with another
        // provider's model — so the editor renders it as "inherit" and the
        // next save clears both fields.
        const provider = presetRole.provider ?? baseRole.provider;
        const model = presetRole.model ?? baseRole.model;
        const routed = typeof provider === 'string' && provider !== ''
          && typeof model === 'string' && model !== '';
        roles[roleId] = {
          enabled: presetRole.enabled ?? baseRole.enabled ?? true,
          provider: routed ? provider : undefined,
          model: routed ? model : undefined,
          effort: presetRole.effort ?? baseRole.effort,
          maxTokens: adv.maxTokens,
          temperature: adv.temperature,
          personaAppend: adv.personaAppend,
          // Council roles may not mount MCP tools (preset/config.js rejects a
          // non-empty list), so their draft always holds []: a stale value in
          // an older document is dropped on the next save instead of being
          // carried forward and refusing the whole write.
          mcps: COUNCIL_ROLE_IDS.includes(roleId)
            ? []
            : Array.isArray(presetRole.mcps ?? baseRole.mcps)
              ? (presetRole.mcps ?? baseRole.mcps).filter((name) => Object.hasOwn(declaredServers, name))
              : undefined,
        };
      }
      return { preset: presetName, roles, settings: settingsDraft(value, base) };
    }

    /**
     * Top-level write ops for the OMO Slim fields the card exposes. Pure.
     *
     * Absent/empty values mean inherit: no op when the user layer has nothing
     * there either. An override equal to the base is unset, mirroring the role
     * layer. Arrays and JSON objects are compared structurally; the timeout is
     * compared numerically (the draft holds the input string).
     * @returns ops shaped like the settings mutate contract.
     */
    function planSettingsOps(base, user, settings) {
      const ops = [];
      if (settings === undefined) return ops;
      const consider = (field, draftValue) => {
        const uv = user?.[field];
        if (draftValue === undefined) {
          if (uv !== undefined) ops.push({ op: 'unset', path: [field] });
          return;
        }
        if (deepEqualJson(draftValue, base?.[field])) {
          if (uv !== undefined) ops.push({ op: 'unset', path: [field] });
          return;
        }
        if (!deepEqualJson(uv, draftValue)) ops.push({ op: 'set', path: [field], value: draftValue });
      };
      // An empty list is "no override", not an explicit empty array: writing []
      // would defeat a shipped default (observer is disabled by default).
      for (const field of SETTINGS_LIST_FIELDS) {
        const value = parseStringList(settings.lists?.[field]);
        consider(field, value.length === 0 ? undefined : value);
      }
      for (const field of SETTINGS_BOOLEAN_FIELDS) {
        const value = settings.booleans?.[field];
        if (typeof value !== 'boolean') { consider(field, undefined); continue; }
        // A switch returning to the shipped setting clears the override.
        const baseValue = typeof base?.[field] === 'boolean' ? base[field] : false;
        consider(field, value === baseValue ? undefined : value);
      }
      const timeout = parseQuestionTimeout(settings.questionTimeoutMs);
      consider('questionTimeoutMs', timeout.ok ? timeout.value : undefined);
      for (const field of SETTINGS_JSON_FIELDS) {
        const parsed = parseJsonField(settings.json?.[field]);
        consider(field, parsed.ok ? parsed.value : undefined);
      }
      return ops;
    }

    /**
     * Minimal user-layer write plan moving `user` toward `draft`, treating any
     * field equal to the base (shipped default) as inherit (unset). Advanced
     * fields have no base default: absent draft value means unset. Exported
     * for unit tests; pure.
     * @returns ops shaped like the settings mutate contract.
     */
    function planUserOps(base, user, draft) {
      const ops = [];
      const presetName = draft.preset;
      for (const roleId of ROLE_IDS) {
        const d = draft.roles?.[roleId] ?? {};
        for (const field of PRESET_FIELDS) {
          // council.enabled is derived from the seats; never write it.
          if (field === 'enabled' && DERIVED_ENABLED_ROLES.has(roleId)) continue;
          const path = ['presets', presetName, roleId, field];
          const dv = d[field];
          const bv = getPath(base, path);
          const uv = getPath(user, path);
          if (dv === undefined || deepEqualJson(dv, bv)) {
            if (uv !== undefined) ops.push({ op: 'unset', path });
          } else if (!deepEqualJson(uv, dv)) {
            ops.push({ op: 'set', path, value: dv });
          }
        }
        for (const field of ADVANCED_FIELDS) {
          const path = ['advanced', 'roles', roleId, field];
          // The draft holds what the input element reports: a STRING, and ''
          // once the user clears it. The namespace document requires a
          // positive integer, so writing the raw value rejected the whole
          // document — the save looked impossible even after the field was
          // emptied. Coerce here (the card already gates saving on a valid
          // number) and treat an empty box as "unset".
          const raw = d[field];
          const dv = raw === undefined || raw === '' ? undefined : parseAdvancedNumber(raw, field);
          const uv = getPath(user, path);
          if (dv === undefined || dv === null) {
            if (uv !== undefined) ops.push({ op: 'unset', path });
          } else if (!deepEqualJson(uv, dv)) {
            ops.push({ op: 'set', path, value: dv });
          }
        }
        for (const field of ADVANCED_TEXT_FIELDS) {
          const path = ['advanced', 'roles', roleId, field];
          const dv = d[field];
          const uv = getPath(user, path);
          if (dv === undefined || dv === '') {
            if (uv !== undefined) ops.push({ op: 'unset', path });
          } else if (!deepEqualJson(uv, dv)) {
            ops.push({ op: 'set', path, value: dv });
          }
        }
      }
      for (const op of planSettingsOps(base, user, draft.settings)) ops.push(op);
      return ops;
    }

    /**
     * Write plan for the top-level preset selection. A named preset sets
     * `preset`; the base option clears it so the document falls back to the
     * shipped default. Pure; exported for unit tests.
     * @returns ops shaped like the settings mutate contract.
     */
    function planPresetOps(user, presetName) {
      const current = typeof user?.preset === 'string' && user.preset !== '' ? user.preset : undefined;
      if (presetName === undefined) {
        return current !== undefined ? [{ op: 'unset', path: ['preset'] }] : [];
      }
      return current === presetName ? [] : [{ op: 'set', path: ['preset'], value: presetName }];
    }

    // ----------------------------------------------------- bundled layer
    /** Mirror of the host-side filter: the schema fills absent lists with []. */
    function stripFilledLists(document, authored) {
      if (!document || typeof document !== 'object') return document;
      const out = cloneJson(document);
      const strip = (entry, own) => {
        if (!entry || typeof entry !== 'object') return;
        for (const key of ['tools', 'deny', 'mcps']) {
          if (Array.isArray(entry[key]) && entry[key].length === 0 && own?.[key] === undefined) delete entry[key];
        }
      };
      const stripRoles = (roles, own) => {
        for (const [roleId, entry] of Object.entries(roles ?? {})) strip(entry, own?.[roleId]);
      };
      for (const [name, preset] of Object.entries(out.presets ?? {})) stripRoles(preset, authored?.presets?.[name]);
      stripRoles(out.roles, authored?.roles);
      return out;
    }

    /** Put the shipped omo-slim presets under the host's factory base. */
    function withBundled(base, bundled) {
      if (!bundled) return base;
      const presets = { ...(base?.presets ?? {}) };
      for (const [name, roles] of Object.entries(bundled.presets ?? {})) {
        presets[name] = { ...roles };
        for (const [roleId, entry] of Object.entries(base?.presets?.[name] ?? {})) {
          presets[name][roleId] = { ...roles[roleId], ...entry };
        }
      }
      return { ...base, presets, mcpNames: bundled.mcpNames ?? [] };
    }

    // ----------------------------------------------------- profile helpers
    /** Extract a raw profile config document from a roster payload entry. */
    function profileConfig(value) {
      if (!value || typeof value !== 'object') return {};
      return cloneJson(value.config ?? value.value ?? value);
    }

    /** The roster shape before the host answers (bundled profile only). */
    function initialProfileRoster(base) {
      return {
        presetNames: Array.isArray(base?.presetNames) ? [...base.presetNames] : [],
        profiles: [{
          id: BUNDLED_PROFILE_ID,
          displayName: BUNDLED_PROFILE_NAME,
          kind: 'bundled',
          isDefaultForNewSessions: true,
          revision: undefined,
          config: undefined,
        }],
        defaultProfileId: BUNDLED_PROFILE_ID,
      };
    }

    /**
     * Normalize the roster payload from profile-list. Always keeps the
     * bundled profile first (it carries the bundled defaults and must remain
     * present even when the host lists nothing), then appends every custom
     * profile. The host is authoritative for names, defaults and revisions.
     */
    function normalizeProfileRoster(base, payload) {
      const initial = {
        ...initialProfileRoster(base),
        ...(payload?.bundled ? { bundled: payload.bundled } : {}),
      };
      const incoming = Array.isArray(payload) ? payload : payload?.profiles;
      if (!Array.isArray(incoming)) return initial;
      const presetNames = Array.isArray(payload?.presetNames)
        ? [...new Set(payload.presetNames.filter((name) => typeof name === 'string' && name.trim() !== ''))]
        : initial.presetNames;
      const profiles = [...initial.profiles];
      for (const item of incoming) {
        if (!item || typeof item !== 'object' || typeof item.id !== 'string' || item.id === NEW_PROFILE_SENTINEL) continue;
        // Defense in depth: only ids this package owns can be edited here; the
        // host filters its roster too, but showing a foreign native preset that
        // the save RPC would refuse would be misleading.
        if (item.id !== BUNDLED_PROFILE_ID && !item.id.startsWith('profile-')) continue;
        const next = {
          id: item.id,
          displayName: typeof item.displayName === 'string' && item.displayName.trim() !== ''
            ? item.displayName.trim()
            : item.id,
          kind: item.id === BUNDLED_PROFILE_ID ? 'bundled' : 'custom',
          isDefaultForNewSessions: item.isDefaultForNewSessions === true,
          revision: item.revision,
          config: item.config === undefined ? undefined : profileConfig(item.config),
          // DSH 0.1.5 reads only the `prefix` persona key: a directory copied
          // from pre-0.1.5 content still carries `text` alone and would fail its
          // whole preset mount. The host flags such profiles so the card can
          // offer the one-click rewrite.
          needsMigration: item.needsMigration === true,
        };
        const index = profiles.findIndex((profile) => profile.id === next.id);
        if (index >= 0) {
          profiles[index] = {
            ...profiles[index],
            ...next,
            config: next.config !== undefined ? next.config : profiles[index].config,
          };
        } else {
          profiles.push(next);
        }
      }
      // The host's new-session default is a NATIVE agent preset id and may be
      // a preset this card does not own (dsh-base ships "standard"). Only an id
      // present in this roster can be marked; a foreign default is reported as
      // no default instead of silently pinning the bundled profile (which
      // would both select the wrong editor target and claim a default that is
      // not actually set).
      const requestedDefaultId = typeof payload?.defaultProfileId === 'string'
        ? payload.defaultProfileId
        : profiles.find((profile) => profile.isDefaultForNewSessions)?.id;
      const defaultProfileId = profiles.some((profile) => profile.id === requestedDefaultId)
        ? requestedDefaultId
        : undefined;
      return {
        profiles: profiles.map((profile) => ({
          ...profile,
          isDefaultForNewSessions: profile.id === defaultProfileId,
        })),
        presetNames,
        defaultProfileId,
        ...(initial.bundled ? { bundled: initial.bundled } : {}),
      };
    }

    /**
     * Resolve a profile config document against the bundled base, yielding the
     * effective configuration (same shape the settings snapshot has) that the
     * editor renders for a custom profile. Accepts both the legacy document
     * (overrides under `presets[<preset>]`) and the compact one (`roles`).
     */
    function mergeProfileConfig(base, doc) {
      const config = profileConfig(doc);
      const presetName = typeof config.preset === 'string'
        ? config.preset
        : typeof base?.preset === 'string'
          ? base.preset
          : 'my-dsh-slim-default';
      const basePreset = base?.presets?.[presetName] ?? {};
      // Role-level merge: an override document supplies ONE field per role and
      // must not shadow the rest of the base role it inherits.
      const inherited = config.presets?.[presetName] ?? {};
      const compact = config.roles ?? {};
      const mergedRoles = {};
      for (const roleId of ROLE_IDS) {
        mergedRoles[roleId] = {
          ...(basePreset[roleId] ?? {}),
          ...(inherited[roleId] ?? {}),
          ...(compact[roleId] ?? {}),
        };
      }
      return {
        preset: presetName,
        mcpServers: { ...(base?.mcpServers ?? {}), ...(config.mcpServers ?? {}) },
        // Top-level OMO Slim options a custom profile may override. Only keys
        // present in the profile document are carried; absent keys stay absent
        // so buildDraft falls back to the shipped/effective value.
        ...Object.fromEntries([
          ...SETTINGS_LIST_FIELDS, ...SETTINGS_BOOLEAN_FIELDS,
          'questionTimeoutMs', ...SETTINGS_JSON_FIELDS,
        ].filter((key) => config[key] !== undefined).map((key) => [key, cloneJson(config[key])])),
        presets: {
          ...(base?.presets ?? {}),
          [presetName]: {
            ...basePreset,
            ...inherited,
            ...compact,
            ...mergedRoles,
          },
        },
        advanced: {
          ...(base?.advanced ?? {}),
          roles: {
            ...(base?.advanced?.roles ?? {}),
            ...Object.fromEntries(ROLE_IDS.map((roleId) => [roleId, {
              ...(base?.advanced?.roles?.[roleId] ?? {}),
              ...(config.advanced?.roles?.[roleId] ?? {}),
            }])),
          },
        },
      };
    }

    /** The draft profile object opened by the "new configuration" item. */
    function createNewProfileDraft(sourceEffective) {
      return {
        id: NEW_PROFILE_SENTINEL,
        displayName: '',
        kind: 'draft',
        isDefaultForNewSessions: false,
        revision: undefined,
        sourceConfig: cloneJson(sourceEffective ?? {}),
      };
    }

    /** Display-name validation shared with the host's own rules (≤64, unique). */
    function validateProfileName(raw, profiles = [], currentId) {
      const displayName = String(raw ?? '').trim();
      if (displayName.length === 0) return { valid: false, reason: 'required', value: displayName };
      if (displayName.length > 64) return { valid: false, reason: 'too-long', value: displayName };
      const duplicate = (profiles ?? []).some((profile) => profile.id !== currentId
        && String(profile.displayName ?? '').trim().toLocaleLowerCase() === displayName.toLocaleLowerCase());
      if (duplicate) return { valid: false, reason: 'conflict', value: displayName };
      return { valid: true, value: displayName };
    }

    /**
     * Whether a profile can be deleted. Only a PERSISTED custom profile
     * qualifies: the bundled preset is declared by this package's patch row
     * (there is no dict record to remove) and the in-place new-profile draft
     * has not been stored yet. The revision is the fence the delete RPC
     * requires, so a profile without one cannot be removed safely.
     */
    function canDeleteProfile(profile) {
      return Boolean(profile)
        && profile.kind === 'custom'
        && typeof profile.revision === 'string'
        && profile.revision !== '';
    }

    /**
     * Whether the "set as default for new sessions" action exists for a
     * profile: any non-default profile — bundled included, so the default can
     * always be switched back — but never the in-place new-profile draft.
     */
    function canSetDefault(profile) {
      return Boolean(profile)
        && profile.kind !== 'draft'
        && profile.isDefaultForNewSessions !== true;
    }

    /** Whether `id` names a profile the dropdown can select, or the draft. */
    function selectionInRoster(id, roster) {
      return id === NEW_PROFILE_SENTINEL
        || (Array.isArray(roster?.profiles) && roster.profiles.some((profile) => profile.id === id));
    }

    /**
     * The dropdown selection once the roster is known: the new-session
     * default, unless the user already picked a profile manually (anything
     * other than the still-untouched bundled initial value). Only ids present
     * in the roster are selectable: the host default may be a native preset
     * this card does not own, and a custom profile may disappear on reload.
     */
    function resolveInitialSelection(current, roster) {
      const known = new Set((roster?.profiles ?? []).map((profile) => profile.id));
      if (current === NEW_PROFILE_SENTINEL) return current;
      const wanted = roster?.defaultProfileId;
      if (current !== undefined && known.has(current)) {
        return current === BUNDLED_PROFILE_ID
          && wanted !== undefined
          && wanted !== BUNDLED_PROFILE_ID
          && known.has(wanted)
          ? wanted
          : current;
      }
      return wanted !== undefined && known.has(wanted) ? wanted : BUNDLED_PROFILE_ID;
    }

    /**
     * Which write path the Save action takes. The resolved profile must be the
     * selected id: a fallback profile rendered after a roster reload must never
     * be saved under another id (the 0.8.0 default-profile bug: selectedId was
     * the host's foreign "standard" id while selectedProfile fell back to the
     * bundled profile, so the bundled save never ran).
     * @returns 'bundled' | 'create' | 'custom' | 'invalid'
     */
    function profileSaveMode(selectedId, selectedProfile) {
      if (selectedId === NEW_PROFILE_SENTINEL) return 'create';
      if (!selectedProfile || selectedProfile.id !== selectedId) return 'invalid';
      if (selectedProfile.kind === 'bundled') return 'bundled';
      return typeof selectedProfile.revision === 'string' && selectedProfile.revision.length > 0
        ? 'custom'
        : 'invalid';
    }

    /**
     * Serialize one draft into the profile configuration document the host
     * persists as profile.json. Only fields differing from the referenced
     * baseline are written (unset = inherit the bundled defaults), so resetting
     * a profile to defaults saves an empty document.
     */
    function draftToConfig(draft, original, baseline) {
      const config = profileConfig(original);
      const preset = typeof draft?.preset === 'string' ? draft.preset : (config.preset ?? 'my-dsh-slim-default');
      const effective = baseline ?? config;
      // Compare against the editor's own view of the baseline: a draft built
      // from buildDraft(effective) yields exact equality for untouched fields,
      // so only genuine overrides are persisted (unset = inherit defaults).
      const baselineDraft = buildDraft(effective, effective?.advanced, baseline ?? config);
      const out = {
        preset,
        mcpServers: config.mcpServers ?? {},
        presets: {},
        advanced: { roles: {} },
      };
      for (const roleId of ROLE_IDS) {
        const role = draft?.roles?.[roleId] ?? {};
        const baseRole = baselineDraft.roles[roleId] ?? {};
        const record = {};
        for (const field of PRESET_FIELDS) {
          if (field === 'enabled' && DERIVED_ENABLED_ROLES.has(roleId)) continue;
          const value = role[field];
          if (value === undefined || deepEqualJson(value, baseRole[field])) continue;
          record[field] = value;
        }
        if (Object.keys(record).length > 0) out.presets[preset] = { ...(out.presets[preset] ?? {}), [roleId]: record };
        const advanced = {};
        for (const field of ADVANCED_FIELDS) {
          const value = role[field];
          if (value === undefined || value === '' || deepEqualJson(value, baseRole[field])) continue;
          advanced[field] = parseAdvancedNumber(value, field);
        }
        for (const field of ADVANCED_TEXT_FIELDS) {
          const value = role[field];
          if (value === undefined || value === '' || deepEqualJson(value, baseRole[field])) continue;
          advanced[field] = value;
        }
        if (Object.keys(advanced).length > 0) out.advanced.roles[roleId] = advanced;
      }
      // Top-level settings a custom profile overrides: written only when they
      // differ from the baseline draft, exactly like the role layer.
      const settings = draft?.settings;
      if (settings !== undefined) {
        const baseSettings = baselineDraft.settings ?? {};
        const record = {};
        for (const field of SETTINGS_LIST_FIELDS) {
          const value = parseStringList(settings.lists?.[field]);
          if (value.length === 0 || deepEqualJson(value, parseStringList(baseSettings.lists?.[field]))) continue;
          record[field] = value;
        }
        for (const field of SETTINGS_BOOLEAN_FIELDS) {
          const user = settings.booleans?.[field];
          if (typeof user !== 'boolean') continue;
          const baseValue = typeof baseSettings.booleans?.[field] === 'boolean' ? baseSettings.booleans[field] : false;
          if (user === baseValue) continue;
          record[field] = user;
        }
        const timeout = parseQuestionTimeout(settings.questionTimeoutMs);
        if (timeout.ok && timeout.value !== undefined && timeout.value !== parseQuestionTimeout(baseSettings.questionTimeoutMs).value) {
          record.questionTimeoutMs = timeout.value;
        }
        for (const field of SETTINGS_JSON_FIELDS) {
          const parsed = parseJsonField(settings.json?.[field]);
          if (!parsed.ok || parsed.value === undefined) continue;
          if (deepEqualJson(parsed.value, parseJsonField(baseSettings.json?.[field]).value)) continue;
          record[field] = parsed.value;
        }
        Object.assign(out, record);
      }
      return out;
    }

    function createProfileRequest(displayName, draft, original, baseline) {
      return { displayName: String(displayName).trim(), config: draftToConfig(draft, original, baseline) };
    }

    function unwrapProfileRpc(response) {
      if (response?.ok === true) return response.value;
      if (response?.result?.ok === true) return response.result.value;
      if (response && response.profiles) return response;
      return undefined;
    }

    /** Thin adapter over the loopback RPC; undefined when the host has none. */
    function createProfileAdapter(connection) {
      const rpc = connection?.rpc;
      if (!rpc || typeof rpc.call !== 'function') return undefined;
      const call = (method, payload) => rpc.call(PROFILE_RPC_PATH, method, payload).then((response) => {
        const value = unwrapProfileRpc(response);
        if (value === undefined) {
          const error = new Error(response?.error?.message ?? `profile API ${method} failed`);
          error.code = response?.error?.code;
          throw error;
        }
        return value;
      });
      return {
        list: () => call(PROFILE_RPC_METHODS.list, {}),
        create: (payload) => call(PROFILE_RPC_METHODS.create, payload),
        save: (payload) => call(PROFILE_RPC_METHODS.save, payload),
        setDefault: (profileId) => call(PROFILE_RPC_METHODS.setDefault, { profileId }),
        migrate: (profileId) => call(PROFILE_RPC_METHODS.migrate, { profileId }),
        delete: (payload) => call(PROFILE_RPC_METHODS.delete, payload),
      };
    }

    function profileErrorKey(error) {
      const code = String(error?.code ?? error?.status ?? '').toLowerCase();
      const message = String(error?.message ?? '').toLowerCase();
      if (code.includes('conflict') || code === '409' || message.includes('conflict') || message.includes('already exists')) return 'conflict';
      return 'save';
    }

    /**
     * Classify a profile-delete failure into the copy the dialog shows. The RPC
     * returns distinct codes for each refusal; folding them into one generic
     * "failed" would hide the only actionable one (IS_DEFAULT tells the user to
     * pick another default first).
     * @returns {'conflict'|'not-found'|'is-default'|'failed'}
     */
    function deleteErrorKey(error) {
      const code = String(error?.code ?? error?.status ?? '').toUpperCase();
      if (code === 'PROFILE_IS_DEFAULT') return 'is-default';
      if (code === 'PROFILE_NOT_FOUND') return 'not-found';
      if (code === 'PROFILE_CONFLICT') return 'conflict';
      const message = String(error?.message ?? '').toLowerCase();
      if (message.includes('conflict') || message.includes('changed since')) return 'conflict';
      if (message.includes('does not exist')) return 'not-found';
      if (message.includes('default for new sessions')) return 'is-default';
      return 'failed';
    }

    /**
     * One settings-namespace write. DSH 0.2.x resolves false when the host
     * refuses a write (revision conflict or validation); 0.1.5 resolved
     * undefined on success, so only an explicit false is a rejection. A thrown
     * transport error is also a failure. Exported for unit tests.
     * @returns {Promise<{ok: true} | {ok: false, reason: 'conflict'|'error', error?: unknown}>}
     */
    async function writeSettings(scope, writeOps, revision) {
      try {
        const result = await scope.mutate(writeOps, revision);
        return result === false ? { ok: false, reason: 'conflict' } : { ok: true };
      } catch (error) {
        return { ok: false, reason: 'error', error };
      }
    }

    // ------------------------------------------------------------ components
    const color = {
      text: 'var(--dsw-alias-label-primary)',
      secondary: 'var(--dsw-alias-label-secondary)',
      tertiary: 'var(--dsw-alias-label-tertiary)',
      hover: 'var(--dsw-alias-interactive-bg-hover)',
      border: 'var(--dsw-alias-border-l3)',
      menuBg: 'var(--dsw-specific-menu)',
      warn: 'var(--dsw-alias-state-warn-label)',
      warnBg: 'var(--dsw-alias-bg-module-platform)',
    };

    function Switch({ checked, disabled, onChange, label }) {
      const track = {
        width: 34, height: 20, borderRadius: 10, cursor: disabled ? 'default' : 'pointer',
        border: `1px solid ${color.border}`, background: checked ? 'var(--dsw-alias-label-primary)' : color.hover,
        opacity: disabled ? 0.4 : 1, position: 'relative', flex: 'none', transition: 'background .12s',
      };
      const knob = {
        position: 'absolute', top: 2, left: checked ? 16 : 2, width: 14, height: 14, borderRadius: 7,
        background: checked ? 'var(--dsw-specific-menu)' : color.tertiary, transition: 'left .12s',
      };
      return React.createElement('button', {
        type: 'button', role: 'switch', 'aria-checked': checked, 'aria-label': label,
        disabled, onClick: disabled ? undefined : onChange, style: { ...track, border: 'none', padding: 0 },
      }, React.createElement('span', { style: knob }));
    }

    function Field({ label, children, hint, grow = true }) {
      // `grow` is the horizontal layout's default (controls share one row).
      // In a COLUMN container the same `1 1 160px` becomes a 160px-tall floor,
      // which is what left a band of empty space under the seat-prompt box.
      return React.createElement('label', { style: { display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0, flex: grow ? '1 1 160px' : '0 0 auto' } },
        React.createElement('span', { style: { fontSize: 12, lineHeight: '18px', color: color.secondary } }, label),
        children,
        hint ? React.createElement('span', { style: { fontSize: 11, lineHeight: '16px', color: color.tertiary } }, hint) : null,
      );
    }

    // A native <select> hands its own background-color to the popup, and
    // Windows/Linux Blink draws that popup itself — macOS uses the AppKit menu
    // and ignores CSS, which is why the desktop app never showed the report.
    // `transparent` composited the option list onto white while the option text
    // stayed light: a white-on-white menu whose entries only surfaced under the
    // pointer's highlight (issue #12). Painting the card surface token keeps a
    // closed control visually unchanged and gives the popup a real backdrop.
    const controlStyle = {
      height: 30, fontSize: 13, color: color.text, background: 'var(--dsw-alias-bg-layer-3)',
      border: `1px solid ${color.border}`, borderRadius: 8, padding: '0 8px', minWidth: 0, width: '100%',
    };

    function McpSelect({ servers, value, disabled, onChange, t }) {
      const available = Object.keys(servers ?? {}).sort();
      // Nothing to choose from: an empty control reads as broken, so the row
      // omits it entirely until the document declares a server.
      if (available.length === 0) return null;
      const selected = Array.isArray(value) ? value.filter((name) => available.includes(name)) : [];
      // One switch per declared server, not a multi-select: a native <select
      // multiple> needs ctrl/cmd-click and has no touch affordance.
      return React.createElement(Field, { label: t('mcps'), hint: t('mcpsHint'), grow: false },
        React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
          available.map((name) => React.createElement('div', {
            key: name, style: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 },
          },
          React.createElement(Switch, {
            checked: selected.includes(name),
            disabled,
            label: t('mcps') + ': ' + name,
            onChange: () => onChange(selected.includes(name)
              ? selected.filter((entry) => entry !== name)
              : [...selected, name]),
          }),
          React.createElement('span', {
            style: { fontSize: 13, color: color.text, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' },
          }, name)))));
    }

    function ModelSelect({ groups, status, provider, model, onChange, disabled, t }) {
      // A route is BOTH halves or neither (issue #11). A provider without a
      // model cannot describe a reachable target, and filling the missing half
      // from the session would pair one provider id with another provider's
      // model id; such a value renders — and saves — as "inherit".
      const routed = typeof provider === 'string' && provider !== ''
        && typeof model === 'string' && model !== '';
      const known = routed && groups.some((g) => g.id === provider && g.models.some((m) => m.id === model));
      // Select values are the synthetic "<provider>/<modelId>" — the current
      // value must use the SAME form or the browser falls back to the first
      // option (found in GUI acceptance: oracle showed Flash instead of Pro).
      const synthetic = routed ? `${provider}/${model}` : '';
      const options = [
        // Inherit is a first-class choice, not an empty state: it is what each
        // role runs on until the user pins a model, and the only way BACK after
        // pinning one. It stays available while the catalog loads, because
        // following the session model needs no catalog at all.
        React.createElement('option', { key: 'inherit', value: '' }, t('modelInherit')),
      ];
      if (routed && !known) {
        options.push(React.createElement('option', { key: 'current', value: synthetic }, `${t('currentValueTag')}: ${synthetic}`));
      }
      for (const group of groups) {
        options.push(React.createElement('optgroup', { key: group.id, label: group.name },
          group.models.map((m) => React.createElement('option', { key: m.id, value: `${group.id}/${m.id}` }, m.name || m.id))));
      }
      // Catalog state is a NOTICE, not the selected value. The old placeholder
      // doubled as both, so an inheriting role (or any role on a host that
      // exposes no catalog) looked like an installation with no providers.
      const notice = status === 'loading' ? t('modelsLoading')
        : status === 'error' ? t('modelsError')
          : groups.length === 0 ? t('modelsEmpty') : undefined;
      if (notice !== undefined) {
        options.push(React.createElement('option', { key: 'catalog', value: '__catalog__', disabled: true }, notice));
      }
      return React.createElement('select', {
        value: synthetic, disabled,
        onChange: (e) => {
          const next = e.target.value;
          // Clearing BOTH halves is what "inherit" persists as: the bundled
          // profile writes two `unset` ops, a custom profile omits both fields,
          // and the host then resolves the session's own model.
          if (next === '') { onChange(undefined, undefined); return; }
          if (!known && next === synthetic) return;
          const slash = next.indexOf('/');
          if (slash < 0) return;
          onChange(next.slice(0, slash), next.slice(slash + 1));
        }, style: { ...controlStyle, appearance: 'auto' },
      }, options);
    }

    /**
     * The delegation-settings dropdown. For the bundled profile the base
     * option and named presets lead; custom profiles and the create sentinel
     * follow. A custom profile keeps one bundled entry so the user can switch
     * back to it.
     */
    function ProfileSelect({ profiles, presetNames = [], selectedId, presetValue, onChange, disabled, t }) {
      const onBundled = selectedId === BUNDLED_PROFILE_ID;
      const selectedValue = onBundled
        ? (presetValue ? presetOptionValue(presetValue) : '')
        : selectedId;
      const presetLabel = (name) => t('presetOption').replace('{preset}', name);
      const profileLabel = (profile) => `${profile.displayName}${profile.isDefaultForNewSessions ? ` · ${t('newSessionDefault')}` : ''}`;
      // The active preset must render even if the host roster lags one reload
      // behind; otherwise the native select would silently show the base option.
      const availablePresets = presetValue && !presetNames.includes(presetValue)
        ? [...presetNames, presetValue]
        : presetNames;
      const selectStyle = {
        ...controlStyle,
        height: 44,
        width: 'min(100%, 320px)',
        flex: '1 1 220px',
        fontWeight: 600,
        cursor: disabled ? 'not-allowed' : 'pointer',
      };
      const optionProps = (key, value) => ({ key, value, style: { minHeight: 44 } });
      const presetOptions = onBundled
        ? [
          React.createElement('option', optionProps('base', ''), t('noPreset')),
          ...availablePresets.map((name) => React.createElement('option',
            optionProps(presetOptionValue(name), presetOptionValue(name)), presetLabel(name))),
        ]
        : profiles
          .filter((profile) => profile.id === BUNDLED_PROFILE_ID)
          .map((profile) => React.createElement('option', optionProps(profile.id, profile.id), profileLabel(profile)));
      return React.createElement('select', {
        value: selectedValue,
        disabled,
        'aria-label': t('profile'),
        onChange: (event) => onChange(event.target.value),
        style: selectStyle,
      },
        ...presetOptions,
        ...profiles
          .filter((profile) => profile.id !== BUNDLED_PROFILE_ID)
          .map((profile) => React.createElement('option', optionProps(profile.id, profile.id), profileLabel(profile))),
        React.createElement('option', { key: '__sep__', value: '__sep__', disabled: true, style: { minHeight: 44 } }, '────────────'),
        React.createElement('option', optionProps(NEW_PROFILE_SENTINEL, NEW_PROFILE_SENTINEL), `+ ${t('newProfile')}（${t('newProfileHint')}）`),
      );
    }

    function RoleRow({ roleId, draft, groups, modelsStatus, servers, writable, advOpen, onAdvancedToggle, onChange, t, showSwitch = true, statusText }) {
      const role = draft.roles[roleId];
      const locked = roleId === 'observer';
      const effortOptions = effortOptionsFor(groups, role.provider, role.model);
      // A switched-off role is never dispatched, so a stale effort its model
      // cannot take is not an error: observer ships disabled, and letting it
      // fail this check would lock the whole card on any model without "high".
      const effortBad = effortGatesSave(role, groups);
      const hintKey = effortHintKey(role);
      const routed = roleRouted(role);
      const descKey = COUNCIL_DESC_KEYS[roleId] ?? `role${roleId[0].toUpperCase()}${roleId.slice(1)}`;
      const invalid = {
        maxTokens: role.maxTokens !== undefined && role.maxTokens !== '' && parseAdvancedNumber(role.maxTokens, 'maxTokens') === null,
        temperature: role.temperature !== undefined && role.temperature !== '' && parseAdvancedNumber(role.temperature, 'temperature') === null,
        personaAppend: personaAppendInvalid(role.personaAppend),
      };
      // Two-line layout (GUI acceptance): line 1 = switch + name + description;
      // line 2 = model select (grows, full model names visible) + effort +
      // advanced toggle — controls align across roles regardless of name length.
      return React.createElement('div', { style: { border: `1px solid ${color.border}`, borderRadius: 10, padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 8 } },
        React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 } },
          showSwitch
            ? React.createElement(Switch, {
              checked: role.enabled !== false, disabled: locked,
              onChange: () => onChange(roleId, { enabled: !(role.enabled !== false) }), label: `${roleId} ${t('enabled')}`,
            })
            : React.createElement('span', {
              style: { fontSize: 11, lineHeight: '16px', padding: '2px 8px', borderRadius: 999, border: `1px solid ${color.border}`, color: color.secondary, flex: 'none' },
            }, statusText),
          React.createElement('span', { style: { fontSize: 13, fontWeight: 600, color: color.text, flex: 'none' } }, roleId),
          React.createElement('span', {
            style: { fontSize: 11, color: color.tertiary, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
          }, t(descKey)),
        ),
        React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 } },
          React.createElement('div', { style: { flex: '1 1 auto', minWidth: 0 } },
            React.createElement(ModelSelect, {
              groups, status: modelsStatus, provider: role.provider, model: role.model, disabled: locked,
              onChange: (provider, model) => onChange(roleId, roleModelPatch(provider, model)), t,
            }),
          ),
          React.createElement('select', {
            // The select must never display a level the configuration does not
            // hold. With `value` absent from the options the browser falls back
            // to the FIRST option, which is exactly how the card showed "none"
            // while the stored value was still "max": the error line and the
            // control disagreed, and re-picking "none" did not fire a change.
            // A mismatched value now renders the placeholder instead, and the
            // error line names the level the configuration still holds. The
            // placeholder exists only for that mismatch: with no mismatch an
            // unset role selects the follow-session option, so the placeholder
            // is neither shown nor selectable.
            value: effortSelectValue(role, effortBad), disabled: locked, 'aria-label': t('effort'),
            onChange: (e) => onChange(roleId, { effort: e.target.value === '' ? undefined : e.target.value }),
            style: { ...controlStyle, width: 120, flex: 'none' },
          },
            effortBad ? React.createElement('option', { value: '', disabled: true }, t('effortPlaceholder')) : null,
            effortOptions.map((option) => React.createElement('option', { key: option.value, value: option.value }, effortLabel(option, t))),
          ),
          React.createElement('button', {
            // The label is text, not just a glyph: an icon-only control
            // disappeared outright whenever the host renamed the icon set
            // (0.2.1 → `OutlineMedium`), which made the advanced fields — the
            // only place to set maxTokens or temperature — unreachable.
            type: 'button', 'aria-label': t('advanced'), 'aria-expanded': advOpen,
            onClick: onAdvancedToggle,
            style: {
              background: 'none', border: 'none', cursor: 'pointer', color: color.tertiary,
              padding: '2px 4px', flex: 'none', display: 'flex', alignItems: 'center', gap: 2,
              fontSize: 11, lineHeight: '16px', fontFamily: 'inherit',
            },
          },
            t('advanced'),
            renderIcon(ui, ICON_CHEVRON, { size: 14, style: { transform: advOpen ? 'rotate(180deg)' : 'none', transition: 'transform .12s' } }),
          ),
        ),
        hintKey ? React.createElement('div', { style: { fontSize: 11, lineHeight: '16px', color: color.tertiary } }, t(hintKey)) : null,
        effortBad ? React.createElement('div', { style: { fontSize: 12, lineHeight: '16px', color: 'var(--dsw-alias-state-error-primary)' } },
          t('effortMismatch').replace('{effort}', String(role.effort))) : null,
        locked ? React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 6, color: color.warn, fontSize: 12 } },
          renderIcon(ui, ICON_WARNING, { size: 14 }), t('observerLocked')) : null,
        advOpen ? React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 6, borderTop: `1px solid ${color.border}`, paddingTop: 8 } },
          // Council roles (seats and the synthesizer) cannot mount MCP tools:
          // preset/config.js rejects a non-empty list outright, so the row
          // renders nothing instead of a control whose value would be refused.
          COUNCIL_ROLE_IDS.includes(roleId)
            ? null
            : React.createElement(McpSelect, {
              servers, value: role.mcps, disabled: locked || !writable,
              onChange: (names) => onChange(roleId, { mcps: names }), t,
            }),
          React.createElement('div', { style: { display: 'flex', gap: 12 } },
            React.createElement(Field, { label: t('maxTokens') },
              React.createElement(ui.Input, {
                value: role.maxTokens ?? '', placeholder: ' ', inputMode: 'numeric', disabled: locked || !routed,
                onChange: (e) => onChange(roleId, { maxTokens: e.target.value }), style: controlStyle,
              })),
            React.createElement(Field, { label: t('temperature') },
              React.createElement(ui.Input, {
                value: role.temperature ?? '', placeholder: ' ', inputMode: 'decimal', disabled: locked,
                onChange: (e) => onChange(roleId, { temperature: e.target.value }), style: controlStyle,
              })),
          ),
          !routed
            ? React.createElement('span', { style: { fontSize: 11, lineHeight: '16px', color: color.tertiary } }, t('maxTokensFollowHint'))
            : (role.maxTokens === undefined || role.maxTokens === '')
              ? React.createElement('span', { style: { fontSize: 11, lineHeight: '16px', color: color.tertiary } }, t('maxTokensEmptyHint'))
              : null,
          COUNCIL_ROLE_IDS.includes(roleId) ? React.createElement(Field, {
            label: t(roleId === COUNCIL_ROLE_ID ? 'councilPrompt' : 'personaAppend'),
            grow: false,
          },
            React.createElement('textarea', {
              value: role.personaAppend ?? '', rows: 3,
              placeholder: t(roleId === COUNCIL_ROLE_ID ? 'councilPromptHint' : 'personaAppendHint'), disabled: locked,
              onChange: (e) => onChange(roleId, { personaAppend: e.target.value === '' ? undefined : e.target.value }),
              // controlStyle carries `height: 30` (single-line) and a
              // content-box width of 100%: the box would both hug the top and
              // spill past the card's padding by its own padding + border.
              style: {
                ...controlStyle, height: 'auto', padding: '6px 8px', boxSizing: 'border-box',
                minHeight: 56, resize: 'vertical', fontFamily: 'inherit', width: '100%',
              },
            })) : null,
          (invalid.maxTokens || invalid.temperature || invalid.personaAppend) ? React.createElement('span', { style: { fontSize: 12, color: 'var(--dsw-alias-state-error-primary)' } },
            invalid.personaAppend ? t('personaAppendInvalid') : invalid.maxTokens ? t('invalidMaxTokens') : t('invalidTemperature')) : null,
          React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 6, color: color.warn, fontSize: 12, background: color.warnBg, borderRadius: 8, padding: '6px 8px' } },
            renderIcon(ui, ICON_WARNING, { size: 14 }), t('advancedWarn')),
        ) : null,
      );
    }

    // -------------------------------------------------------------- card
    /**
     * Top-level OMO Slim options: list fields, boolean switches, the interview
     * timeout, and JSON objects. Layout mirrors the role rows (one bordered
     * group per concern). Inert OpenCode-only controls stay visible but say so;
     * they are persisted as configuration, which is honest about parity.
     */
    function TopLevelSettings({ settings, writable, onChange, t }) {
      const list = settings?.lists ?? {};
      const booleans = settings?.booleans ?? {};
      const json = settings?.json ?? {};
      const updateList = (field) => (event) => onChange({ lists: { ...list, [field]: event.target.value } });
      const updateBoolean = (field, value) => onChange({ booleans: { ...booleans, [field]: value } });
      const updateJson = (field) => (event) => onChange({ json: { ...json, [field]: event.target.value } });
      const multiLineStyle = {
        ...controlStyle, height: 'auto', padding: '6px 8px', boxSizing: 'border-box',
        minHeight: 52, resize: 'vertical', fontFamily: 'inherit', width: '100%',
      };
      const group = (title, children, hint) => React.createElement('div', {
        style: { border: `1px solid ${color.border}`, borderRadius: 10, padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 8 },
      },
        title ? React.createElement('span', { style: { fontSize: 13, fontWeight: 600, color: color.text } }, title) : null,
        hint ? React.createElement('span', { style: { fontSize: 11, lineHeight: '16px', color: color.tertiary } }, hint) : null,
        ...children);

      const behavior = group(t('settingsBehavior'), [
        React.createElement('span', { key: 'hint', style: { fontSize: 11, lineHeight: '16px', color: color.tertiary } }, t('settingsBehaviorHint')),
        ...SETTINGS_LIST_FIELDS.map((field) => React.createElement(Field, {
          key: field, label: t('settings_' + field), grow: false,
          hint: field === 'disabled_hooks' ? t('settingsHooksHint')
            : field === 'disabled_commands' ? t('settingsCommandsHint') : undefined,
        }, React.createElement('textarea', {
          value: list[field] ?? '',
          rows: 2,
          placeholder: ' ',
          disabled: !writable,
          onChange: updateList(field),
          style: multiLineStyle,
        }))),
      ], undefined);

      const switchRows = [];
      for (const field of SETTINGS_BOOLEAN_FIELDS) {
        switchRows.push(React.createElement('div', { key: field, style: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 } },
          React.createElement(Switch, {
            checked: booleans[field] === true,
            disabled: !writable,
            label: t('settings_' + field),
            onChange: () => updateBoolean(field, booleans[field] !== true),
          }),
          React.createElement('span', { style: { fontSize: 13, color: color.text, minWidth: 0 } }, t('settings_' + field))));
      }
      for (const field of SETTINGS_INERT_SWITCHES) {
        switchRows.push(React.createElement('div', { key: field, style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', minWidth: 0 } },
          React.createElement('span', { style: { fontSize: 13, color: color.tertiary, minWidth: 0 } }, t('settings_' + field)),
          React.createElement('span', { style: { fontSize: 11, color: color.warn } }, t('inertOpenCodeOnly'))));
      }
      const switches = group(t('settingsSwitches'), switchRows, t('settingsSwitchesHint'));

      const numeric = group(t('settingsNumeric'), [
        React.createElement(Field, { key: 'timeout', label: t('settings_questionTimeoutMs'), hint: t('settingsQuestionTimeoutHint'), grow: false },
          React.createElement(ui.Input, {
            value: settings?.questionTimeoutMs ?? '',
            placeholder: ' ',
            inputMode: 'numeric',
            disabled: !writable,
            onChange: (event) => onChange({ questionTimeoutMs: event.target.value }),
            style: controlStyle,
          })),
        parseQuestionTimeout(settings?.questionTimeoutMs).ok
          ? null
          : React.createElement('span', { key: 'timeout-error', style: { fontSize: 12, color: 'var(--dsw-alias-state-error-primary)' } }, t('settingsTimeoutInvalid')),
      ], undefined);

      const jsonRows = [];
      for (const field of SETTINGS_JSON_FIELDS) {
        const parsed = parseJsonField(json[field]);
        jsonRows.push(React.createElement('div', { key: field, style: { display: 'flex', flexDirection: 'column', gap: 4 } },
          React.createElement(Field, {
            label: `${t('settings_' + field)}${SETTINGS_INERT_JSON.has(field) ? ' — ' + t('inertOpenCodeOnly') : ''}`,
            grow: false,
          },
            React.createElement('textarea', {
              value: json[field] ?? '',
              rows: 3,
              placeholder: ' ',
              disabled: !writable,
              onChange: updateJson(field),
              style: { ...multiLineStyle, minHeight: 64, fontFamily: 'monospace', fontSize: 12 },
            })),
          field === 'council' && parsed.ok
            ? React.createElement('span', { style: { fontSize: 11, lineHeight: '16px', color: color.tertiary } }, t('settingsCouncilHint'))
            : null,
          parsed.ok ? null : React.createElement('span', {
            style: { fontSize: 12, color: 'var(--dsw-alias-state-error-primary)' },
          }, t('settingsJsonInvalid'))));
      }
      const jsonGroup = group(t('settingsJson'), jsonRows, t('settingsJsonHint'));

      return React.createElement(React.Fragment, null, behavior, switches, numeric, jsonGroup);
    }

    /**
     * The orchestrator as the card can identify it. The host catalog exposes
     * the deployment default, not the session's live selection, so the card
     * labels that route honestly, falls back to an explicit "inherits the
     * session model" notice, and offers no edit control: the composer's model
     * picker owns the live route.
     */
    function OrchestratorSection({ models, role, t }) {
      const hostDefault = models.status === 'ready' ? models.default : undefined;
      const label = hostDefault === undefined ? 'orchestratorModelInherited' : 'orchestratorModelHostDefault';
      const modelText = hostDefault === undefined
        ? '—'
        : `${hostDefault.provider}/${hostDefault.model}${hostDefault.effort ? ' · ' + hostDefault.effort : ''}`;
      // The shipped document pins only the orchestrator's effort; it has no
      // route of its own because it IS the session's model.
      const effort = typeof role?.effort === 'string' && role.effort !== '' ? role.effort : undefined;
      return React.createElement('div', { style: { border: `1px solid ${color.border}`, borderRadius: 10, padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 6 } },
        React.createElement('span', { style: { fontSize: 13, fontWeight: 600, color: color.text } }, t('orchestratorGroup')),
        React.createElement(Field, { label: t(label), grow: false },
          React.createElement('span', {
            style: { fontSize: 13, color: hostDefault === undefined ? color.tertiary : color.text, lineHeight: '18px', wordBreak: 'break-all' },
          }, modelText)),
        effort === undefined ? null : React.createElement(Field, { label: t('effort'), grow: false },
          React.createElement('span', { style: { fontSize: 13, color: color.text, lineHeight: '18px' } },
            effortLabel({ value: effort, label: effort }, t))),
        React.createElement('span', { style: { fontSize: 11, lineHeight: '16px', color: color.tertiary } }, t('orchestratorNote')),
      );
    }

    /**
     * The revision fence to send with a write.
     *
     * React state lags the host: `mutate` bumps the revision, and the row
     * restart that follows can bump it again before the next render. Reading
     * the live snapshot keeps a second save possible without a manual reload.
     */
    function liveRevision(scope, fallback) {
      try {
        const current = scope?.getSnapshot?.();
        return current?.revision ?? fallback;
      } catch {
        return fallback;
      }
    }

    function SettingsCard({ scope, connection, remote, t }) {
      const [snap, setSnap] = React.useState(scope.getSnapshot());
      React.useEffect(() => scope.subscribe(() => setSnap(scope.getSnapshot())), [scope]);
      // draft === undefined → clean (mirror the snapshot / profile config);
      // object → staged edits.
      const [draft, setDraft] = React.useState(undefined);
      const [roster, setRoster] = React.useState(() => initialProfileRoster({}));
      const [selectedId, setSelectedId] = React.useState(BUNDLED_PROFILE_ID);
      // The in-place draft profile opened by the "new configuration" item.
      const [newDraft, setNewDraft] = React.useState(undefined);
      // Pending selection while the user decides the dirty-guard prompt.
      const [pendingSwitch, setPendingSwitch] = React.useState(undefined);
      // Naming dialog: {open, input, error}.
      const [nameModal, setNameModal] = React.useState({ open: false, input: '', error: undefined });
      const [profileError, setProfileError] = React.useState(undefined);
      const profileAdapter = React.useMemo(() => createProfileAdapter(connection), [connection]);
      // advOpen per role id: the advanced sub-section visibility.
      const [expanded, setExpanded] = React.useState(() => Object.fromEntries(ROLE_IDS.map((id) => [id, false])));
      const [saving, setSaving] = React.useState(false);
      const [confirmReset, setConfirmReset] = React.useState(false);
      // Delete confirmation: an independent modal because the removal is final
      // and the profile name is the only proof of what is about to disappear.
      const [deleteModal, setDeleteModal] = React.useState({ open: false, profileId: undefined, displayName: '', revision: undefined, error: undefined });
      const [toast, setToast] = React.useState(null);
      const [models, setModels] = React.useState({ status: 'loading', groups: [], default: undefined });
      const loadModels = React.useCallback(() => {
        // DSH 0.1.2: the model catalog moved behind the host remote face
        // (ctx.remote.session.modelCatalog()); 0.1.1's connection.api.llm is
        // gone. Degrade to the error notice when the face is unavailable so
        // the card still renders with configured values intact.
        if (remote?.session?.modelCatalog === undefined) {
          setModels({ status: 'error', groups: [], default: undefined });
          return;
        }
        Promise.resolve(remote.session.modelCatalog()).then((response) => {
          if (response?.ok !== true || response.value === undefined) {
            setModels({ status: 'error', groups: [], default: undefined });
            return;
          }
          const groups = (response.value.groups ?? []).map((group) => ({
            id: group.id,
            name: group.name,
            models: group.models.map((model) => ({
              id: model.id,
              name: model.name,
              // reasoning.efforts are the per-model supported effort levels;
              // the effort dropdown and its mismatch check read them here.
              ...(model.reasoning === undefined ? {} : { reasoning: model.reasoning }),
            })),
          }));
          // `default` is the deployment's model for an unconfigured session:
          // the card shows it as the orchestrator's host route (read-only).
          const hostDefault = response.value.default;
          setModels({
            status: 'ready',
            groups,
            default: hostDefault && typeof hostDefault.provider === 'string' && typeof hostDefault.model === 'string'
              ? { provider: hostDefault.provider, model: hostDefault.model, effort: hostDefault.reasoningEffort }
              : undefined,
          });
        }).catch(() => setModels({ status: 'error', groups: [], default: undefined }));
      }, [remote]);
      React.useEffect(() => { loadModels(); }, [loadModels]);

      const writable = snap.writable === true;
      const user = snap.user ?? EMPTY_USER;
      const effective = snap.value ? stripFilledLists(snap.value, user) : EMPTY_EFFECTIVE;
      // Effects depend on the host object; the editor reads it with the
      // shipped presets underneath.
      const hostBase = snap.base ?? EMPTY_BASE;
      const base = withBundled(hostBase, roster.bundled);
      // Profiles persist a delta against the BUNDLED defaults (not against
      // the profile's own saved snapshot): with the wrong baseline a second
      // save rewrites profile.json and silently drops fields that matched
      // the previous save (e.g. explorer=A saved first, designer=B saved
      // second would lose explorer).
      const defaultsBaseline = mergeProfileConfig(base, {});

      const refreshRoster = React.useCallback(() => {
        if (!profileAdapter) return Promise.resolve();
        return profileAdapter.list().then((payload) => {
          setRoster(normalizeProfileRoster(hostBase, payload));
          setProfileError(undefined);
        }).catch(() => {
          setRoster(initialProfileRoster(hostBase));
          setProfileError(t('profileListFailed'));
        });
      }, [profileAdapter, hostBase]);
      React.useEffect(() => {
        if (!profileAdapter) return undefined;
        let alive = true;
        profileAdapter.list().then((payload) => {
          if (!alive) return;
          const next = normalizeProfileRoster(hostBase, payload);
          setRoster(next);
          // Open the card on the NEW-SESSION DEFAULT (not hard-coded on the
          // bundled profile). Only while the user has not picked anything yet
          // (still on the bundled initial value); a later manual selection is
          // never overridden.
          setSelectedId((current) => resolveInitialSelection(current, next));
        }).catch(() => {
          if (!alive) return;
          setRoster(initialProfileRoster(hostBase));
          setProfileError(t('profileListFailed'));
        });
        return () => { alive = false; };
      }, [profileAdapter, hostBase]);

      // A roster reload can drop the selected custom profile (or leave a stale
      // id from a host default this card does not own). Never edit a fallback
      // profile under a stale id: reset to a valid selection and drop the old
      // edits, which belonged to the profile that disappeared.
      React.useEffect(() => {
        if (selectionInRoster(selectedId, roster)) return;
        setDraft(undefined);
        setProfileError(undefined);
        setPendingSwitch(undefined);
        setSelectedId(resolveInitialSelection(selectedId, roster));
      }, [roster, selectedId]);

      // The profile object currently edited: roster entry, or the sentinel draft.
      const selectedProfile = selectedId === NEW_PROFILE_SENTINEL
        ? newDraft
        : roster.profiles.find((profile) => profile.id === selectedId) ?? roster.profiles[0];
      // Writes are gated by an invariant: the resolved profile must be the
      // selected id. Display may fall back to the first roster entry while a
      // reconciliation is pending, but that fallback is never saved under a
      // different id.
      const saveMode = profileSaveMode(selectedId, selectedProfile);
      const isBundledProfile = selectedProfile?.kind === 'bundled';
      // The RESOLVED configuration the editor renders: settings snapshot for
      // the bundled profile, base ⊕ profile.json for custom profiles, and the
      // frozen copy-of-current for the new-profile draft.
      const editEffective = isBundledProfile
        ? effective
        : selectedId === NEW_PROFILE_SENTINEL
          ? (newDraft?.sourceConfig ?? base)
          : mergeProfileConfig(base, selectedProfile?.config ?? {});
      const current = draft ?? buildDraft(editEffective, editEffective?.advanced, base);
      const baseline = buildDraft(editEffective, editEffective?.advanced, base);
      const ops = isBundledProfile && draft !== undefined
        ? planUserOps(base, user, draft)
        : [];
      const dirty = isBundledProfile
        ? ops.length > 0
        : draft !== undefined && !deepEqualJson(draft, baseline);
      const invalid = ROLE_IDS.some((roleId) => {
        const role = current.roles[roleId];
        return parseAdvancedNumber(role.maxTokens, 'maxTokens') === null
          || parseAdvancedNumber(role.temperature, 'temperature') === null
          || personaAppendInvalid(role.personaAppend)
          // A stored effort the selected model cannot take (e.g. flash+max)
          // blocks saving until it is reselected — but only for a role that
          // will be dispatched. A disabled role never sends its effort, so
          // failing here (observer ships disabled) would lock the whole card
          // on any model that does not offer that level.
          || effortGatesSave(role, models.groups);
      }) || settingsDraftInvalid(current.settings);

      const changeRole = (roleId, patch) => {
        setDraft((previous) => {
          const next = previous ?? buildDraft(editEffective, editEffective?.advanced, base);
          return { ...next, roles: { ...next.roles, [roleId]: { ...next.roles[roleId], ...patch } } };
        });
      };
      const changeSettings = (patch) => {
        setDraft((previous) => {
          const next = previous ?? buildDraft(editEffective, editEffective?.advanced, base);
          const settings = next.settings ?? settingsDraft(editEffective, base);
          return {
            ...next,
            settings: {
              ...settings,
              ...patch,
              lists: { ...settings.lists, ...(patch.lists ?? {}) },
              booleans: { ...settings.booleans, ...(patch.booleans ?? {}) },
              json: { ...settings.json, ...(patch.json ?? {}) },
            },
          };
        });
      };
      const toggleAdvanced = (roleId) => {
        setExpanded((previous) => ({ ...previous, [roleId]: !previous[roleId] }));
      };
      const run = async (writeOps, doneText) => {
        setSaving(true);
        setProfileError(undefined);
        try {
          // DSH 0.1.2 settings scope: set/unset are top-level fields only;
          // multi-level paths (presets.<preset>.<role>.<field>) go through
          // one atomic mutate(ops) — the documented replacement for the
          // 0.1.1 per-op scope.write (which is gone).
          //
          // The fence comes from the LIVE snapshot, not from React state: an
          // accepted mutation bumps the revision, and the settings row is
          // restarted right after it, which can bump it again. The state copy
          // is then one generation behind, and the next save is rejected as
          // "changed in another window" although the user is the only writer —
          // and stays rejected on every retry because nothing refreshes it.
          let result = await writeSettings(scope, writeOps, liveRevision(scope, snap.revision));
          if (!result.ok && result.reason === 'conflict') {
            result = await writeSettings(scope, writeOps, liveRevision(scope, snap.revision));
          }
          if (!result.ok) {
            // Resync either way so a manual retry starts from what the host
            // actually holds now instead of repeating the same stale fence.
            setSnap(scope.getSnapshot());
            setProfileError(t(result.reason === 'conflict' ? 'profileConflict' : 'profileSaveFailed'));
            return false;
          }
          setSnap(scope.getSnapshot());
          setDraft(undefined);
          setToast({ text: doneText, icon: renderIcon(ui, ICON_CHECK, { size: 14 }) });
          return true;
        } finally {
          setSaving(false);
        }
      };

      // Persist a CUSTOM profile: an atomic whole-document snapshot write with
      // a revision fence (the host refuses stale writers).
      const saveCustom = async (profile, config) => {
        if (!profileAdapter) {
          setProfileError(t('profileUnavailable'));
          return false;
        }
        setSaving(true);
        setProfileError(undefined);
        try {
          const response = await profileAdapter.save({
            id: profile.id,
            config,
            expectedRevision: profile.revision,
          });
          const saved = response?.profile ?? response;
          const revision = typeof saved?.revision === 'string' ? saved.revision : profile.revision;
          setRoster((previous) => ({
            ...previous,
            profiles: previous.profiles.map((entry) => (
              entry.id === profile.id
                // Backfill the just-persisted snapshot so the editor keeps
                // showing the saved values (the save response carries only
                // id/displayName/revision; without the config backfill the
                // card re-renders from the previous profile.json and looks
                // like a reset to defaults).
                ? { ...entry, ...saved, revision, config: profileConfig(config) }
                : entry
            )),
          }));
          setDraft(undefined);
          setToast({ text: t('saved'), icon: renderIcon(ui, ICON_CHECK, { size: 14 }) });
          return true;
        } catch (error) {
          setProfileError(profileErrorKey(error) === 'conflict' ? t('profileConflict') : t('profileSaveFailed'));
          if (profileErrorKey(error) === 'conflict') void refreshRoster();
          return false;
        } finally {
          setSaving(false);
        }
      };

      // The bundled profile saves through the settings namespace (hot, fenced
      // by the host per op). Saving a new-profile draft opens the naming
      // dialog; the create RPC itself is confirmed from the dialog.
      const save = () => {
        if (!dirty || invalid || saving) return;
        if (saveMode === 'bundled') { void run(ops, t('saved')); return; }
        if (saveMode === 'create') {
          setNameModal({ open: true, input: '', error: undefined });
          return;
        }
        if (saveMode !== 'custom' || !selectedProfile) {
          setProfileError(t('profileSaveFailed'));
          return;
        }
        void saveCustom(selectedProfile, draftToConfig(draft, selectedProfile.config, defaultsBaseline));
      };

      const confirmCreate = async () => {
        const validation = validateProfileName(nameModal.input, roster.profiles);
        if (!validation.valid) {
          setNameModal({
            open: true,
            input: nameModal.input,
            error: t(validation.reason === 'conflict' ? 'nameConflict' : validation.reason === 'too-long' ? 'nameTooLong' : 'nameRequired'),
          });
          return;
        }
        if (!profileAdapter) {
          setNameModal({ open: false, input: '', error: undefined });
          setProfileError(t('profileUnavailable'));
          return;
        }
        setSaving(true);
        setProfileError(undefined);
        try {
          // The new profile stores a SNAPSHOT of the draft against the
          // bundled defaults — the merge baseline a fresh profile resolves
          // against. Comparing against the source profile's effective values
          // instead would drop every field inherited from it (a profile
          // created from the GPT series would silently become the defaults
          // plus the one edited field): the draft's differences vs the
          // source are NOT the draft's differences vs the new profile's own
          // base.
          const defaultsEffective = mergeProfileConfig(base, {});
          const snapshot = draftToConfig(draft, newDraft?.sourceConfig, defaultsEffective);
          const response = await profileAdapter.create(createProfileRequest(validation.value, draft, newDraft?.sourceConfig, defaultsEffective));
          const saved = response?.profile ?? response;
          const profile = {
            id: saved?.id,
            displayName: saved?.displayName ?? validation.value,
            kind: 'custom',
            isDefaultForNewSessions: false,
            revision: saved?.revision,
            config: snapshot,
          };
          setRoster((previous) => normalizeProfileRoster(base, {
            bundled: previous.bundled,
            presetNames: previous.presetNames,
            defaultProfileId: previous.defaultProfileId,
            profiles: [...previous.profiles.filter((entry) => entry.id !== profile.id), profile],
          }));
          setNewDraft(undefined);
          setSelectedId(profile.id);
          setDraft(undefined);
          setNameModal({ open: false, input: '', error: undefined });
          setToast({ text: t('saved'), icon: renderIcon(ui, ICON_CHECK, { size: 14 }) });
          if (pendingSwitch) {
            commitSelect(pendingSwitch);
            setPendingSwitch(undefined);
          }
        } catch (error) {
          setProfileError(profileErrorKey(error) === 'conflict' ? t('profileConflict') : t('profileSaveFailed'));
        } finally {
          setSaving(false);
        }
      };

      const makeDefault = async (profileId) => {
        if (!profileAdapter) {
          setProfileError(t('profileUnavailable'));
          return;
        }
        setSaving(true);
        setProfileError(undefined);
        try {
          await profileAdapter.setDefault(profileId);
          await refreshRoster();
          setToast({ text: t('defaultSet'), icon: renderIcon(ui, ICON_CHECK, { size: 14 }) });
        } catch {
          setProfileError(t('profileDefaultFailed'));
        } finally {
          setSaving(false);
        }
      };

      const closeDeleteModal = () => setDeleteModal({ open: false, profileId: undefined, displayName: '', revision: undefined, error: undefined });
      const openDeleteModal = (profile) => {
        if (!profileAdapter) {
          setProfileError(t('profileUnavailable'));
          return;
        }
        if (!canDeleteProfile(profile)) return;
        // The server enforces this too; failing here explains the rule before
        // a round trip and keeps the user out of a dialog that cannot succeed.
        if (profile.isDefaultForNewSessions === true) {
          setProfileError(t('deleteProfileIsDefault'));
          return;
        }
        setProfileError(undefined);
        setDeleteModal({ open: true, profileId: profile.id, displayName: profile.displayName, revision: profile.revision, error: undefined });
      };
      const confirmDelete = async () => {
        const target = deleteModal;
        if (!profileAdapter || !target.profileId) return;
        setSaving(true);
        setProfileError(undefined);
        try {
          await profileAdapter.delete({ id: target.profileId, expectedRevision: target.revision });
          closeDeleteModal();
          // Deleted the profile being edited: point the card at the bundled
          // preset immediately instead of rendering an id that is gone. The
          // roster reload below keeps the dropdown in sync.
          if (selectedId === target.profileId) {
            setDraft(undefined);
            setNewDraft(undefined);
            setPendingSwitch(undefined);
            setSelectedId(BUNDLED_PROFILE_ID);
          }
          setToast({ text: t('deleteProfileDone'), icon: renderIcon(ui, ICON_CHECK, { size: 14 }) });
          await refreshRoster();
        } catch (error) {
          const key = deleteErrorKey(error);
          if (key === 'not-found') {
            // Another window already deleted it: the end state the user asked
            // for holds, so close the dialog and resync instead of retrying.
            closeDeleteModal();
            setProfileError(t('deleteProfileNotFound'));
            await refreshRoster();
          } else {
            setDeleteModal((previous) => ({
              ...previous,
              error: t(key === 'conflict'
                ? 'profileConflict'
                : key === 'is-default' ? 'deleteProfileIsDefault' : 'deleteProfileFailed'),
            }));
          }
        } finally {
          setSaving(false);
        }
      };

      // Rewrite one legacy profile directory into the dual-key persona form so
      // it mounts on DSH 0.1.5 (the host backs the file up first and is
      // idempotent, so a double click is harmless).
      const migrateProfile = async (profileId) => {
        if (!profileAdapter) {
          setProfileError(t('profileUnavailable'));
          return;
        }
        setSaving(true);
        setProfileError(undefined);
        try {
          await profileAdapter.migrate(profileId);
          await refreshRoster();
          setToast({ text: t('profileMigrated'), icon: renderIcon(ui, ICON_CHECK, { size: 14 }) });
        } catch {
          setProfileError(t('profileMigrateFailed'));
        } finally {
          setSaving(false);
        }
      };

      const commitSelect = (nextId) => {
        setDraft(undefined);
        setProfileError(undefined);
        if (nextId === NEW_PROFILE_SENTINEL) {
          setNewDraft(createNewProfileDraft(editEffective));
          setSelectedId(NEW_PROFILE_SENTINEL);
        } else {
          setNewDraft(undefined);
          setSelectedId(nextId);
        }
      };
      // Selecting a preset option mutates only the top-level `preset` field and
      // then lets the existing snapshot/revision flow rebuild the editor. An
      // already-selected option is a no-op.
      const pendingPresetOps = (value) => {
        const opsForPreset = planPresetOps(user, value === '' ? undefined : presetNameFromOption(value));
        return opsForPreset;
      };
      const applyPresetSelection = (value) => {
        const opsForPreset = pendingPresetOps(value);
        if (opsForPreset.length === 0) return;
        void run(opsForPreset, t('saved'));
      };
      const requestSelect = (nextValue) => {
        if (saving) return;
        if (isPresetSelection(nextValue)) {
          if (selectedProfile?.kind !== 'bundled' || !writable) return;
          // Match profile switching: unsaved edits go through the existing
          // save/discard guard before the preset write lands.
          if (dirty) {
            setPendingSwitch(nextValue);
            return;
          }
          applyPresetSelection(nextValue);
          return;
        }
        const nextId = nextValue;
        if (nextId === selectedId) return;
        if (dirty) {
          setPendingSwitch(nextId);
          return;
        }
        commitSelect(nextId);
      };
      // Dirty-guard dialog decision: save-and-switch, discard, or cancel.
      // While the naming dialog is open (sentinel save-and-switch), the guard
      // hides — both would stack on screen otherwise.
      const guard = pendingSwitch !== undefined && !nameModal.open;
      const confirmGuardSave = async () => {
        const presetSwitch = isPresetSelection(pendingSwitch) ? pendingSwitch : undefined;
        if (saveMode === 'bundled') {
          const writeOps = presetSwitch === undefined
            ? ops
            : [...ops, ...pendingPresetOps(presetSwitch)];
          if (writeOps.length > 0 && !(await run(writeOps, t('saved')))) return;
        } else if (saveMode === 'create') {
          setNameModal({ open: true, input: '', error: undefined });
          return; // confirmCreate performs the switch
        } else if (saveMode === 'custom' && selectedProfile) {
          const ok = await saveCustom(selectedProfile, draftToConfig(draft, selectedProfile.config, defaultsBaseline));
          if (!ok) return;
        } else {
          setProfileError(t('profileSaveFailed'));
          return;
        }
        const next = pendingSwitch;
        setPendingSwitch(undefined);
        if (presetSwitch === undefined) commitSelect(next);
      };
      const confirmGuardDiscard = () => {
        const next = pendingSwitch;
        setPendingSwitch(undefined);
        if (isPresetSelection(next)) {
          applyPresetSelection(next);
        } else {
          commitSelect(next);
        }
      };

      const reset = async () => {
        setConfirmReset(false);
        if (isBundledProfile) {
          const resetDraft = buildDraft(base, base?.advanced, base);
          const resetOps = planUserOps(base, user, resetDraft);
          if (resetOps.length === 0) { setDraft(undefined); return; }
          await run(resetOps, t('resetDone'));
          return;
        }
        // Custom profiles: restore the LOCAL edit to the bundled defaults;
        // nothing is persisted until the user saves (spec: reset only touches
        // what is being edited).
        const defaultsDraft = buildDraft(base, base?.advanced, base);
        if (!deepEqualJson(defaultsDraft, baseline)) setDraft(defaultsDraft);
      };
      // Expanded by default: on DSH 0.2 the card is a settings page (the
      // `settings.section` slot), so the content should be visible on entry
      // instead of hiding behind an extra click. The header stays a toggle.
      const [cardOpen, setCardOpen] = React.useState(true);

      const headerButton = React.createElement('button', {
        type: 'button',
        onClick: () => setCardOpen((o) => !o),
        'aria-expanded': cardOpen,
        // Match the host built-in cards' header chrome (dsh-client-ui-settings-plugins):
        // one flex row — text block (title + description stacked, flex:1) then chevron.
        style: {
          appearance: 'none', width: '100%', textAlign: 'left', cursor: 'pointer',
          background: 'none', border: 'none', color: color.text,
          display: 'flex', alignItems: 'center', gap: 12, padding: '14px 16px', borderRadius: 12,
        },
      },
        React.createElement('span', { style: { display: 'flex', flexDirection: 'column', gap: 4, flex: 1, minWidth: 0 } },
          React.createElement('span', { style: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 } },
            React.createElement('span', { style: { fontSize: 15, fontWeight: 600, lineHeight: '1.4', color: color.text } }, 'dsh-omo-slim'),
            React.createElement('span', {
              style: {
                fontSize: 11, lineHeight: '16px', padding: '1px 6px', borderRadius: 999,
                border: `1px solid ${color.border}`, color: color.tertiary, flex: 'none',
              },
            }, `v${VERSION}`),
            !cardOpen && dirty ? renderIcon(ui, ICON_WARNING, { size: 14 }) : null,
          ),
          React.createElement('span', { style: { fontSize: 13, lineHeight: '1.5', color: color.tertiary } }, t('desc')),
        ),
        renderIcon(ui, ICON_CHEVRON, {
          size: 14,
          style: { transform: cardOpen ? 'rotate(180deg)' : 'none', transition: 'transform .12s', color: color.tertiary, flex: 'none' },
        }),
      );

      const enabledSeats = COUNCILLOR_ROLE_IDS.filter((roleId) => {
        const role = current.roles[roleId];
        return role !== undefined && role.enabled !== false;
      });
      const councilOn = enabledSeats.length >= MIN_COUNCIL_SEATS;
      const councilStatusText = councilOn
        ? t('councilOn').replace('{seats}', enabledSeats.map((roleId) => roleId.replace('councillor-', '')).join(', '))
        : t('councilOff');
      const councilWarnings = councilWarningKeys(current).map((key) => t(key));
      // observer is force-disabled (no attachment forwarding yet) and parked
      // last; the Council group takes its previous position above it.
      const cardServers = {
        ...Object.fromEntries((base.mcpNames ?? []).map((name) => [name, true])),
        ...(editEffective.mcpServers ?? base.mcpServers ?? EMPTY_SERVERS),
      };
      const upstreamRows = UPSTREAM_ROLE_IDS.filter((roleId) => roleId !== 'observer').map((roleId) => React.createElement(RoleRow, {
        key: roleId, roleId, draft: current, groups: models.groups, modelsStatus: models.status,
        servers: cardServers, writable,
        advOpen: expanded[roleId] === true,
        onAdvancedToggle: () => toggleAdvanced(roleId), onChange: changeRole, t,
      }));
      const observerRow = React.createElement(RoleRow, {
        key: 'observer', roleId: 'observer', draft: current, groups: models.groups, modelsStatus: models.status,
        servers: cardServers, writable,
        advOpen: expanded.observer === true,
        onAdvancedToggle: () => toggleAdvanced('observer'), onChange: changeRole, t,
      });
      const councilRows = COUNCIL_ROLE_IDS.map((roleId) => React.createElement(RoleRow, {
        key: roleId, roleId, draft: current, groups: models.groups, modelsStatus: models.status,
        servers: cardServers, writable,
        advOpen: expanded[roleId] === true,
        onAdvancedToggle: () => toggleAdvanced(roleId), onChange: changeRole, t,
        // The synthesizer has no switch: it follows the seats. The row only
        // configures its model/effort/prompt and shows the derived state.
        showSwitch: roleId !== COUNCIL_ROLE_ID,
        statusText: councilOn ? t('councilAutoOn') : t('councilAutoOff'),
      }));
      const councilGroup = React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
        React.createElement('div', { style: { display: 'flex', alignItems: 'baseline', gap: 8, minWidth: 0 } },
          React.createElement('span', { style: { fontSize: 13, fontWeight: 600, color: color.text, flex: 'none' } }, t('councilGroup')),
          React.createElement('span', { style: { fontSize: 11, color: councilOn ? color.secondary : color.tertiary, minWidth: 0 } }, councilStatusText),
        ),
        ...councilWarnings.map((text, index) => React.createElement('div', { key: 'warn-' + index, style: { fontSize: 11, lineHeight: '16px', color: color.warn } }, text)),
        ...councilRows,
      );
      const roleRows = [...upstreamRows, councilGroup, observerRow];
      // Orchestrator state in the edited document: the shipped entry overlaid by
      // the user's. It never has a row of its own (no delegation tool), but a
      // pinned route there is what `inheritModelFrom: 'orchestrator'` follows.
      const orchestratorEntry = {
        ...(base.presets?.[current.preset]?.orchestrator ?? EMPTY_ROLE),
        ...(editEffective.presets?.[current.preset]?.orchestrator ?? EMPTY_ROLE),
      };
      const orchestratorSection = React.createElement(OrchestratorSection, {
        models, role: orchestratorEntry, t,
      });
      const topLevelSettings = React.createElement(TopLevelSettings, {
        settings: current.settings, writable, onChange: changeSettings, t,
      });

      // The profile strip lives at the top of the expanded card: choosing a
      // profile only changes WHAT is edited; the session is untouched.
      const profileStrip = React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
        React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 } },
          React.createElement('span', { style: { fontSize: 13, fontWeight: 600, color: color.text, flex: 'none' } }, t('profile')),
          React.createElement('div', { style: { flex: '1 1 260px', minWidth: 0 } },
            React.createElement(ProfileSelect, {
              profiles: roster.profiles,
              presetNames: roster.presetNames ?? [],
              selectedId,
              presetValue: typeof user.preset === 'string' && user.preset !== '' ? user.preset : undefined,
              onChange: requestSelect, disabled: saving, t,
            }),
          ),
          // The dropdown already shows the selected profile's name, so no
          // badge repeats it on the right. The "set as default" action is
          // available for EVERY non-default profile — including the bundled
          // one, so the default can always be switched back — but never for
          // the in-place new-profile draft (nothing exists to point at yet).
          canSetDefault(selectedProfile)
            ? React.createElement(ui.Button, {
              variant: 'outline', size: 'sm', disabled: saving || !writable,
              onClick: () => void makeDefault(selectedProfile.id),
            }, t('setNewSessionDefault'))
            : null,
          // Deleting is final, so the action only exists for a persisted custom
          // profile and always confirms in its own dialog.
          canDeleteProfile(selectedProfile)
            ? React.createElement(ui.Button, {
              variant: 'outline', size: 'sm', disabled: saving || !writable,
              onClick: () => openDeleteModal(selectedProfile),
            }, t('deleteProfile'))
            : null,
        ),
        React.createElement('span', { style: { fontSize: 11, color: color.tertiary, lineHeight: '16px' } }, t('selectionHint')),
        selectedProfile?.needsMigration === true
          ? React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 11, color: color.warn, lineHeight: '16px' } },
            renderIcon(ui, ICON_WARNING, { size: 14 }),
            React.createElement('span', null, t('profileMigrationNeeded')),
            React.createElement(ui.Button, {
              variant: 'outline', size: 'sm', disabled: saving || !writable,
              onClick: () => void migrateProfile(selectedProfile.id),
            }, t('profileMigrate')),
          )
          : null,
        selectedId === NEW_PROFILE_SENTINEL
          ? React.createElement('span', { style: { fontSize: 11, color: color.warn, lineHeight: '16px' } }, t('draftNote'))
          : null,
        profileError
          ? React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 6, color: 'var(--dsw-alias-state-error-primary)', fontSize: 12, lineHeight: '16px' } },
            renderIcon(ui, ICON_WARNING, { size: 14 }), profileError)
          : null,
      );

      // reachable without scrolling; dirty only switches the "unsaved" note
      // and the save button's availability.
      const actions = React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'flex-end' } },
        dirty ? React.createElement('span', { style: { fontSize: 12, color: color.warn, marginRight: 'auto' } }, t('dirty')) : null,
        confirmReset
          ? React.createElement(React.Fragment, null,
            React.createElement('span', { style: { fontSize: 12, color: color.warn } }, t('resetConfirm')),
            React.createElement(ui.Button, { variant: 'outline', size: 'sm', disabled: saving, onClick: () => void reset() }, t('reset')),
            React.createElement(ui.Button, { variant: 'outline', size: 'sm', disabled: saving, onClick: () => setConfirmReset(false) }, '×'),
          )
          : React.createElement(ui.Button, { variant: 'outline', size: 'sm', disabled: saving || !writable, onClick: () => setConfirmReset(true) }, t('reset')),
        React.createElement(ui.Button, {
          variant: 'outline', size: 'sm', disabled: saving || !writable || !dirty || invalid, onClick: save,
        }, saving ? t('saving') : t('save')),
      );

      const nameModalNode = nameModal.open ? React.createElement(ui.Modal, {
        open: true,
        onClose: () => {
          setNameModal({ open: false, input: '', error: undefined });
          // Cancel the naming dialog ends a pending guard switch too: the user
          // stays on the current (still dirty) edit.
          if (pendingSwitch !== undefined) setPendingSwitch(undefined);
        },
        closeLabel: t('cancel'),
        title: t('nameTitle'),
        description: t('nameDescription'),
        footer: React.createElement(React.Fragment, null,
          React.createElement(ui.Button, { variant: 'outline', size: 'sm', disabled: saving, onClick: () => {
            setNameModal({ open: false, input: '', error: undefined });
            if (pendingSwitch !== undefined) setPendingSwitch(undefined);
          } }, t('cancel')),
          React.createElement(ui.Button, { variant: 'primary', size: 'sm', disabled: saving, onClick: () => void confirmCreate() }, t('create')),
        ),
      },
        React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
          // Same column-container trap as the seat prompt: without this the
          // new-profile dialog reserves a 160px-tall field for one text input.
          React.createElement(Field, { label: t('displayName'), grow: false },
            React.createElement(ui.Input, {
              value: nameModal.input,
              disabled: saving,
              placeholder: ' ',
              onChange: (e) => setNameModal((previous) => ({ ...previous, input: e.target.value, error: undefined })),
              style: controlStyle,
            })),
          nameModal.error
            ? React.createElement('span', { style: { fontSize: 12, color: 'var(--dsw-alias-state-error-primary)', lineHeight: '16px' } }, nameModal.error)
            : null,
        ),
      ) : null;

      const guardModalNode = guard ? React.createElement(ui.Modal, {
        open: true,
        onClose: () => setPendingSwitch(undefined),
        closeLabel: t('cancel'),
        title: t('switchTitle'),
        description: t('switchDescription'),
        footer: React.createElement(React.Fragment, null,
          React.createElement(ui.Button, { variant: 'outline', size: 'sm', disabled: saving, onClick: () => setPendingSwitch(undefined) }, t('cancel')),
          React.createElement(ui.Button, { variant: 'outline', size: 'sm', disabled: saving, onClick: confirmGuardDiscard }, t('discard')),
          React.createElement(ui.Button, { variant: 'primary', size: 'sm', disabled: saving, onClick: () => void confirmGuardSave() }, t('saveAndSwitch')),
        ),
      }, null) : null;

      const deleteModalNode = deleteModal.open ? React.createElement(ui.Modal, {
        open: true,
        onClose: closeDeleteModal,
        closeLabel: t('cancel'),
        title: t('deleteProfileTitle'),
        description: t('deleteProfileDescription'),
        footer: React.createElement(React.Fragment, null,
          React.createElement(ui.Button, { variant: 'outline', size: 'sm', disabled: saving, onClick: closeDeleteModal }, t('cancel')),
          React.createElement(ui.Button, { variant: 'primary', size: 'sm', disabled: saving, onClick: () => void confirmDelete() }, t('deleteProfileConfirm')),
        ),
      },
        React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
          React.createElement('span', { style: { fontSize: 13, fontWeight: 600, color: color.text, lineHeight: '18px' } }, deleteModal.displayName),
          selectedId === deleteModal.profileId && dirty
            ? React.createElement('span', { style: { fontSize: 12, color: color.warn, lineHeight: '16px' } }, t('deleteProfileDirty'))
            : null,
          deleteModal.error
            ? React.createElement('span', { style: { fontSize: 12, color: 'var(--dsw-alias-state-error-primary)', lineHeight: '16px' } }, deleteModal.error)
            : null,
        ),
      ) : null;

      // Collapsed cards render only the header row; every editable surface
      // (profile strip, roles, actions, hints, toast mount point) lives
      // behind cardOpen.
      const body = cardOpen ? React.createElement(React.Fragment, null,
        React.createElement('div', { style: { borderTop: '1px solid var(--dsw-alias-border-l2)', padding: '14px 16px 16px', display: 'flex', flexDirection: 'column', gap: 10, color: color.text } },
        profileStrip,
        actions,
        orchestratorSection,
        roleRows,
        topLevelSettings,
        !writable ? React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 6, color: color.warn, fontSize: 12 } },
          renderIcon(ui, ICON_WARNING, { size: 14 }), t('readOnly')) : null,
        React.createElement('span', { style: { fontSize: 11, color: color.tertiary } }, t('effectiveHint')),
        toast ? React.createElement(ui.Toast, { text: toast.text, icon: toast.icon, onDone: () => setToast(null) }) : null,
        ),
      ) : null;

      return React.createElement('div', {
        style: {
          border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 12,
          background: 'var(--dsw-alias-bg-layer-3)',
          display: 'flex', flexDirection: 'column', minWidth: 0, overflow: 'hidden',
        },
      }, headerButton, body, nameModalNode, guardModalNode, deleteModalNode);
    }

    // ----------------------------------------------------------------- apply
    const name = NS;
    // `remote` / `remote.session` exist on DSH 0.2 — the host's own Subagent
    // settings page injects the same pair and calls
    // `ctx.remote.session.modelCatalog()` for its model picker. Inject them so
    // the card's dropdown gets the full provider/model catalog.
    const inject = ['slots', 'locale', 'connection', 'remote', 'remote.session', 'configForms'];

    function apply(ctx) {
      const gaps = missingPrimitives(uiPrimitives);
      if (gaps.length > 0) {
        console.warn('[dsh-omo-slim] host ui-primitives missing ' + gaps.join(', ') + ' — settings card disabled');
        return;
      }
      // The host locale service resolves the active language: `ru` dictionaries
      // are used when the host locale starts with `ru`, every other language
      // falls back to `en` (see packages/client/locale README: lookup walks the
      // active language's declared fallback chain).
      ctx.effect(() => ctx.locale.register(NS, { ru, en }), 'dsh-omo-slim: dictionaries');
      const t = ctx.locale.bind(NS);
      // DSH 0.2 desktop renders plugin configuration as a settings page: the
      // settings shell draws the active `settings.section` entry (its own
      // General/Models pages and third-party cards such as dsh-better-sidebar
      // all register there). The older `plugins.item` slot is not rendered by
      // that UI, so a card registered only there stays invisible.
      const scope = ctx.configForms.get(NS);
      ctx.effect(() => ctx.configForms.whileServed([NS], () => ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: NS,
        order: 100,
        label: () => BUNDLED_PROFILE_NAME,
        locale: NS,
        inject: () => ({ t }),
      }, () => React.createElement(SettingsCard, { t, scope, connection: ctx.connection, remote: ctx.remote })))), 'dsh-omo-slim: settings page');
    }

    exports.name = name;
    exports.VERSION = VERSION;
    exports.inject = inject;
    exports.apply = apply;
    exports.REQUIRED_PRIMITIVES = REQUIRED_PRIMITIVES;
    exports.missingPrimitives = missingPrimitives;
    exports.planUserOps = planUserOps;
    exports.planPresetOps = planPresetOps;
    exports.planSettingsOps = planSettingsOps;
    exports.parseStringList = parseStringList;
    exports.parseJsonField = parseJsonField;
    exports.parseQuestionTimeout = parseQuestionTimeout;
    exports.settingsDraftInvalid = settingsDraftInvalid;
    exports.TopLevelSettings = TopLevelSettings;
    exports.SETTINGS_LIST_FIELDS = SETTINGS_LIST_FIELDS;
    exports.SETTINGS_BOOLEAN_FIELDS = SETTINGS_BOOLEAN_FIELDS;
    exports.SETTINGS_INERT_SWITCHES = SETTINGS_INERT_SWITCHES;
    exports.SETTINGS_JSON_FIELDS = SETTINGS_JSON_FIELDS;
    exports.SETTINGS_INERT_JSON = SETTINGS_INERT_JSON;
    exports.buildDraft = buildDraft;
    exports.effortOptionsFor = effortOptionsFor;
    exports.effortLabel = effortLabel;
    exports.effortSelectValue = effortSelectValue;
    exports.effortHintKey = effortHintKey;
    exports.roleModelPatch = roleModelPatch;
    exports.effortMismatch = effortMismatch;
    exports.effortGatesSave = effortGatesSave;
    exports.initialProfileRoster = initialProfileRoster;
    exports.stripFilledLists = stripFilledLists;
    exports.withBundled = withBundled;
    exports.normalizeProfileRoster = normalizeProfileRoster;
    exports.mergeProfileConfig = mergeProfileConfig;
    exports.councilWarningKeys = councilWarningKeys;
    exports.validateProfileName = validateProfileName;
    exports.draftToConfig = draftToConfig;
    exports.createProfileAdapter = createProfileAdapter;
    exports.unwrapProfileRpc = unwrapProfileRpc;
    exports.ProfileSelect = ProfileSelect;
    exports.ModelSelect = ModelSelect;
    exports.canSetDefault = canSetDefault;
    exports.canDeleteProfile = canDeleteProfile;
    exports.deleteErrorKey = deleteErrorKey;
    exports.resolveInitialSelection = resolveInitialSelection;
    exports.selectionInRoster = selectionInRoster;
    exports.profileSaveMode = profileSaveMode;
    exports.writeSettings = writeSettings;
    exports.liveRevision = liveRevision;
    // Icon resolution is exported for the regression test: the card's advanced
    // toggle became invisible on hosts that renamed every glyph to
    // `OutlineMedium`, and an icon-only control has no other trace to assert.
    exports.ICON_CHEVRON = ICON_CHEVRON;
    exports.ICON_CHECK = ICON_CHECK;
    exports.ICON_WARNING = ICON_WARNING;
    exports.resolveIcon = (names) => icon(ui, names);
    return module.exports;
  },
});
