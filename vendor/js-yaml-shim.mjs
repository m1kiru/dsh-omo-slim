// Parse bundle patches with the same dialect (JSON schema plus the `!!js` tag)
// the host uses. The repository vendors js-yaml as a plain ESM build so the
// layout tests run offline; an installed DSH profile is only a fallback.
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const vendored = join(dirname(new URL(import.meta.url).pathname), 'js-yaml.mjs');

function locate() {
  if (existsSync(vendored)) return vendored;
  const candidates = [];
  try { candidates.push(require.resolve('js-yaml')); } catch {}
  if (process.env.DSH_PROFILE_DIR) candidates.push(join(process.env.DSH_PROFILE_DIR, 'node_modules', 'js-yaml', 'index.js'));
  if (process.env.DSH_HOME) candidates.push(join(process.env.DSH_HOME, 'profiles', 'desktop', 'node_modules', 'js-yaml', 'index.js'));
  if (process.env.USERPROFILE) candidates.push(join(process.env.USERPROFILE, '.dsh', 'profiles', 'desktop', 'node_modules', 'js-yaml', 'index.js'));
  return candidates.find((candidate) => existsSync(candidate));
}

const found = locate();
if (found === undefined) {
  throw new Error('js-yaml was not found; set DSH_PROFILE_DIR to an installed DSH profile to run the layout tests');
}

export default (await import(pathToFileURL(found).href)).default;
