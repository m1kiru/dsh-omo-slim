// T0 static validation for the declarative preset line.
//
// The repository root is the package: its export map serves the preset, the
// profile registry and the client bundle, and cordis.patch.yml names those
// subpaths. This script asserts the invariants that would otherwise fail
// silently on a real host.
//
// Usage: node scripts/t0-validate.mjs
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { plugins } from '../preset/preset.js';
import { stockConfig } from '../preset/roles.js';
import { ADMITTED_PRERELEASE_CORES, VERIFIED_HOST_VERSIONS, hostVerdict } from '../lib/host-version.js';
import { auditHostRows, referenceHostDir } from './audit-host-rows.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let failures = 0;
const pass = (line) => console.log(`PASS ${line}`);
const fail = (line) => { failures += 1; console.log(`FAIL ${line}`); };
const check = (ok, line) => (ok ? pass(line) : fail(line));
const read = (file) => readFileSync(join(root, file), 'utf8');
const json = (file) => JSON.parse(read(file));

// ---------------------------------------------------------------- manifests
const manifest = json('package.json');
check(manifest.name === 'dsh-omo-slim', 'the manifest names dsh-omo-slim');
check(/^\d+\.\d+\.\d+$/.test(manifest.version), `release version carries no prerelease suffix (${manifest.version})`);
const clientVersion = read('client/client.js').match(/const VERSION = '([^']+)';/);
check(clientVersion?.[1] === manifest.version, `client.js header version matches package.json (${clientVersion?.[1] ?? 'missing'})`);

// ------------------------------------------------------------- export maps
const EXPORTS = {
  '.': 'lib/index.js',
  './engine': 'engine/index.js',
  './engine/compile': 'engine/compile.js',
  './preset': 'preset/preset.js',
  './profile-registry': 'lib/profile-registry.js',
  './client': 'client/client.js',
};
for (const [key, target] of Object.entries(EXPORTS)) {
  const actual = manifest.exports?.[key];
  check(actual === `./${target}` && existsSync(join(root, target)), `export ${key} → ${target}`);
}
check(manifest.dsh?.bundle?.patch === './cordis.patch.yml' && existsSync(join(root, 'cordis.patch.yml')), 'the manifest declares the bundle patch');
check(manifest.dsh?.client?.platform === 'web', 'the manifest declares its web client');

// ------------------------------------------------------------ bundle patches
// Rows must name exported subpaths: a path-based row is a second client-module
// source for the same package on a full web host.
const ROWS = ['preset-dsh-omo-slim:dsh-omo-slim/preset', 'dsh-omo-slim-profiles:dsh-omo-slim/profile-registry', 'dsh-omo-slim:dsh-omo-slim'];
const patch = read('cordis.patch.yml');
for (const row of ROWS) {
  const [id, name] = row.split(':');
  check(new RegExp(`id:\\s*${id}\\s*\\n\\s*name:\\s*'${name.replace(/[/]/g, '\\/')}'`).test(patch), `bundle patch declares ${id} as ${name}`);
}
check(!/name:\s*'\.\.?\//.test(patch), 'bundle patch uses no relative-path row names');

// ------------------------------------------------------- host range wiring
const hostVersion = read('lib/host-version.js');
const min = /MIN_HOST_VERSION = '([^']+)'/.exec(hostVersion)?.[1];
const max = /MAX_HOST_VERSION_EXCLUSIVE = '([^']+)'/.exec(hostVersion)?.[1];
check(Boolean(min && max), `host-version.js declares the admitted range (${min} .. ${max})`);
const engines = manifest.engines?.dsh ?? '';
check(engines === `>=${min} <${max}`, `engines.dsh matches host-version.js (${engines})`);
for (const [name, range] of Object.entries(manifest.peerDependencies ?? {})) {
  check(range === `>=${min} <${max}`, `peer ${name} pinned to the same range`);
}

// The host's manifest gate uses includePrerelease:true; ours is npm-default
// semantics plus an explicit per-core allow-list. Keep both intents pinned so a
// future edit cannot silently widen or narrow admission.
check(JSON.stringify(ADMITTED_PRERELEASE_CORES) === '["0.2.0","0.2.1","0.2.2","0.2.3"]',
  `prerelease cores are explicit (${JSON.stringify(ADMITTED_PRERELEASE_CORES)})`);
check(VERIFIED_HOST_VERSIONS.includes('0.2.2-rc.4') && VERIFIED_HOST_VERSIONS.includes('0.2.2-rc.1')
  && VERIFIED_HOST_VERSIONS.includes('0.2.1-rc.2') && VERIFIED_HOST_VERSIONS.includes('0.2.0-rc.2'),
  `verified hosts name both lines (${VERIFIED_HOST_VERSIONS.join(', ')})`);
check(hostVerdict('0.2.1-rc.2').status === 'ok', 'gate admits the 0.2.1 line');
check(hostVerdict('0.2.2-rc.4').status === 'ok', 'gate admits the verified 0.2.2 prerelease');
check(hostVerdict('0.2.3-rc.1').status === 'ok', 'gate admits the verified 0.2.3 prerelease core');

// --------------------------------------------------- published file surface
const files = manifest.files ?? [];
for (const required of ['lib', 'engine', 'preset', 'client', 'config', 'prompts', 'cordis.patch.yml', 'LICENSE']) {
  check(files.includes(required), `files[] ships ${required}`);
}
check(existsSync(join(root, 'config', 'bundled.jsonc')), 'config/bundled.jsonc is present');
check(existsSync(join(root, 'prompts')), 'prompts/ is present');

// ------------------------------------------------------------- layout state
for (const file of ['agent.cordis.yml', 'preset.yml', 'config-loader.js', 'role-subagent.js']) {
  check(!existsSync(join(root, file)), `no directory-preset remnant at the root (${file})`);
}
check(existsSync(join(root, 'test')), 'test/ is present');

// -------------------------------------------------- agent-plane row intent
// A preset row is a definition, not a patch: shipping a dead host value becomes
// effective on 0.2.0 and can silently drop a capability. Pin the intended values
// here, and cross-check every shared host row with the audit below whenever a
// reference host is installed.
const flatten = (rows) => rows.flatMap((row) => [row, ...(row.group && Array.isArray(row.config) ? flatten(row.config) : [])]);
const rows = flatten(plugins);
const toolWeb = rows.find((row) => row.id === 'tool-web');
check(toolWeb?.config?.fetch === true && toolWeb?.config?.searchTimeoutMs === 60000,
  `tool-web keeps web_fetch enabled with the search timeout (${JSON.stringify(toolWeb?.config ?? null)})`);
const planMode = rows.find((row) => row.id === 'plan-mode');
check(typeof planMode?.config?.section === 'string' && planMode.config.section.trim() !== '',
  'plan-mode carries a non-empty baseline section (the host text is inherited at mount time)');

// 0.2.1 rejects persona/toolFilter at the top of the stock apply; the wrapper
// applies both on the child scope instead. Assert on the STOCK-SHAPED config,
// not the YAML row: roleRow.definition still carries the persona for our own
// modules, and that is intentional.
const sampleRole = rows.find((row) => row.id.startsWith('tool-subagent-'));
check(Boolean(sampleRole), 'the preset declares at least one role row');
const sampleStock = stockConfig(sampleRole.config, { agentOptions: {}, persona: 'p', toolName: 'probe', toolFilter: { deny: ['write'] } });
check(!('persona' in sampleStock) && !('toolFilter' in sampleStock),
  'stockConfig never forwards persona/toolFilter (0.2.1 rejects them)');
check(sampleStock.toolName === 'probe' && !('definition' in sampleStock),
  'stockConfig still forwards toolName and drops definition');

// ------------------------------------------------------- host-row audit
const audit = auditHostRows({ referenceDir: referenceHostDir() });
if (audit.skipped) {
  console.log(`SKIP host-row audit: ${audit.skipped}`);
} else {
  for (const failure of audit.failures) fail(failure);
  const { same, known, off, hostOff } = audit.summary;
  pass(`host-row audit (${same} identical, ${known} listed divergence, ${off} listed absence, ${hostOff} host default-off)`);
}

console.log(failures === 0 ? '\nT0 OK' : `\nT0 FAILED (${failures})`);
process.exit(failures === 0 ? 0 : 1);
