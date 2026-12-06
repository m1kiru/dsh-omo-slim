// quota-probe.js - the provider balance probe (the ClaudeHub quota/balance
// side of the profile).
//
// Upstream (the OpenCode side of the profile) ran a plugin that polled the
// provider balance endpoint and showed the remaining credit. DSH has no
// balance surface of its own, but a provider that publishes a balance URL can
// still be polled, so this module registers one read-only model-facing tool,
// `quota_status`, that asks that endpoint and reports what is left.
//
// The endpoint is configuration, not a guess: it comes from the row config or
// from the environment. No key is logged, no provider is assumed, and a
// provider that publishes no balance endpoint leaves the tool reporting
// exactly that instead of inventing a number.
//
// This file is a standalone singleton row: it registers one globally named
// tool, so it must never be folded into roles.js (that file is applied once
// per role row and a duplicate tool name fails the whole preset mount).

import { hostImport } from './bridge.js';

export const name = 'quota-probe';
// `loader` is the host's module loader: the only component that can resolve
// @deepseek-ai/* for a plugin that lives outside the DSH installation.
export const inject = ['tools', 'loader'];

/** Environment names that may carry the balance endpoint. */
export const ENDPOINT_ENV = Object.freeze(['DSH_QUOTA_ENDPOINT', 'CLAUDEHUB_BALANCE_URL']);

/** Environment names that may carry the API key for that endpoint. */
export const KEY_ENV = Object.freeze(['DSH_QUOTA_API_KEY', 'CLAUDEHUB_API_KEY']);

/** Default request timeout. */
export const DEFAULT_TIMEOUT_MS = 10000;

/**
 * Build the request for the balance endpoint. Pure.
 * @param {{endpoint?: string, headers?: Record<string, string>, timeoutMs?: number}} [config]
 * @param {Record<string, string|undefined>} [env]
 * @returns {{url: string, headers: Record<string, string>, timeoutMs: number}|null}
 */
export function buildQuotaRequest(config = {}, env = {}) {
  const endpoint = config.endpoint ?? ENDPOINT_ENV.map((name) => env[name]).find((value) => typeof value === 'string' && value !== '');
  if (typeof endpoint !== 'string' || endpoint === '') return null;
  const headers = { accept: 'application/json' };
  const key = KEY_ENV.map((name) => env[name]).find((value) => typeof value === 'string' && value !== '');
  if (key !== undefined) headers.authorization = 'Bearer ' + key;
  for (const [name, value] of Object.entries(config.headers ?? {})) {
    if (typeof value === 'string') headers[name.toLowerCase()] = value;
  }
  const timeoutMs = Number.isSafeInteger(config.timeoutMs) && config.timeoutMs > 0 ? config.timeoutMs : DEFAULT_TIMEOUT_MS;
  return { url: endpoint, headers, timeoutMs };
}

/**
 * Read a balance out of a provider response. Tolerant on purpose: providers
 * spell it `balance`, `credits`, `remaining` or nest it under `data`.
 * @param {unknown} body - the parsed JSON body.
 * @returns {{ok: boolean, balance: number|null, currency: string|null, remaining: number|null}}
 */
export function parseQuotaBody(body) {
  const empty = { ok: false, balance: null, currency: null, remaining: null };
  if (body === null || typeof body !== 'object') return empty;
  const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
  const root = isObject(body.data) ? body.data : body;
  // Providers nest the number under different containers: `data`, `quota`,
  // `balance.amount`. Read them in that order of specificity.
  const sources = [root];
  for (const container of ['quota', 'balance', 'credit']) {
    if (isObject(root[container])) sources.push(root[container]);
  }
  const pick = (keys) => {
    for (const source of sources) {
      for (const key of keys) {
        const value = source[key];
        if (typeof value === 'number' && Number.isFinite(value)) return value;
        if (typeof value === 'string' && value !== '' && Number.isFinite(Number(value))) return Number(value);
      }
    }
    return null;
  };
  const balance = pick(['balance', 'credits', 'credit', 'remaining_balance', 'amount']);
  const remaining = pick(['remaining', 'quota_remaining', 'left']);
  let currency = null;
  for (const source of sources) {
    for (const candidate of [source.currency, source.currency_code, source.unit]) {
      if (typeof candidate === 'string' && candidate !== '') {
        currency = candidate;
        break;
      }
    }
    if (currency !== null) break;
  }
  if (balance === null && remaining === null) return empty;
  return { ok: true, balance, currency, remaining };
}

/** The model-facing text of one probe result. Pure. */
export function formatQuotaText(result) {
  if (result?.kind === 'unavailable') return 'quota_status: ' + result.reason;
  if (result?.balance !== null && result?.balance !== undefined) {
    return 'quota_status: remaining balance ' + result.balance + (result.currency ? ' ' + result.currency : '');
  }
  if (result?.remaining !== null && result?.remaining !== undefined) {
    return 'quota_status: remaining quota ' + result.remaining;
  }
  return 'quota_status: the provider answered, but the response carried no readable balance.';
}

export async function apply(ctx, config = {}) {
  const [tools] = await Promise.all([hostImport(ctx, '@deepseek-ai/dsh-tools')]);
  const { defineTool } = tools;
  const fetchImpl = config.fetch ?? globalThis.fetch;
  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'quota_status',
    description: [
      'Read-only lookup of the provider balance for the current profile.',
      'Returns the remaining credit the provider reports, or says plainly that no balance endpoint is configured.',
      'Use it before a long run when the user asks about quota, balance or remaining credit.',
    ].join(' '),
    parameters: {},
    output: {
      schema: { oneOf: [
        {
          type: 'object',
          additionalProperties: false,
          properties: {
            kind: { type: 'string', required: true, const: 'balance' },
            balance: { type: 'number', required: false },
            remaining: { type: 'number', required: false },
            currency: { type: 'string', required: false },
          },
        },
        {
          type: 'object',
          additionalProperties: false,
          properties: {
            kind: { type: 'string', required: true, const: 'unavailable' },
            reason: { type: 'string', required: true },
          },
        },
      ] },
      render: (_args, value) => [{ type: 'text', text: formatQuotaText(value) }],
    },
    isConcurrencySafe: () => true,
    async execute() {
      const request = buildQuotaRequest(config, process.env);
      if (request === null) {
        return { kind: 'unavailable', reason: 'no balance endpoint configured. Set DSH_QUOTA_ENDPOINT (or the row config endpoint) to the provider balance URL.' };
      }
      if (typeof fetchImpl !== 'function') {
        return { kind: 'unavailable', reason: 'this runtime has no fetch implementation.' };
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), request.timeoutMs);
      try {
        const response = await fetchImpl(request.url, { headers: request.headers, signal: controller.signal });
        if (!response?.ok) {
          return { kind: 'unavailable', reason: 'the balance endpoint answered ' + String(response?.status ?? 'nothing') + '.' };
        }
        const body = await response.json();
        const parsed = parseQuotaBody(body);
        if (!parsed.ok) return { kind: 'unavailable', reason: 'the balance endpoint answered, but the body carried no readable balance.' };
        return { kind: 'balance', balance: parsed.balance, remaining: parsed.remaining, currency: parsed.currency };
      } catch (error) {
        return { kind: 'unavailable', reason: 'the balance endpoint could not be reached: ' + String(error?.message ?? error) };
      } finally {
        clearTimeout(timer);
      }
    },
  })), 'quota-probe: tool');
}
