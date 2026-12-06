// The balance probe: configuration is explicit, and a provider that answers
// with something unreadable says so instead of inventing a number.
import test from 'node:test';
import assert from 'node:assert/strict';

import { buildQuotaRequest, formatQuotaText, parseQuotaBody } from '../quota-probe.js';

test('the endpoint comes from the row config', () => {
  const request = buildQuotaRequest({ endpoint: 'https://api.example/balance' }, {});
  assert.equal(request.url, 'https://api.example/balance');
  assert.equal(request.timeoutMs, 10000);
});

test('the endpoint and the key come from the environment', () => {
  const request = buildQuotaRequest({}, { CLAUDEHUB_BALANCE_URL: 'https://hub.example/balance', CLAUDEHUB_API_KEY: 'secret-token' });
  assert.equal(request.url, 'https://hub.example/balance');
  assert.equal(request.headers.authorization, 'Bearer secret-token');
});

test('without an endpoint there is no request', () => {
  assert.equal(buildQuotaRequest({}, {}), null);
});

test('the balance is read from the shapes providers use', () => {
  assert.equal(parseQuotaBody({ balance: 12.5 }).balance, 12.5);
  assert.equal(parseQuotaBody({ credits: '3' }).balance, 3);
  assert.equal(parseQuotaBody({ data: { balance: 7 } }).balance, 7);
  assert.equal(parseQuotaBody({ quota: { remaining: 4 } }).remaining, 4);
  assert.equal(parseQuotaBody({ balance: { amount: 1 } }).balance, 1);
  assert.equal(parseQuotaBody({}).ok, false);
});

test('the currency is reported when the provider sends one', () => {
  assert.equal(parseQuotaBody({ balance: 2, currency: 'USD' }).currency, 'USD');
});

test('the model-facing text states the balance', () => {
  assert.match(formatQuotaText({ kind: 'balance', balance: 4.25, currency: 'USD' }), /4\.25 USD/);
  assert.match(formatQuotaText({ kind: 'unavailable', reason: 'no endpoint configured' }), /no endpoint configured/);
});
