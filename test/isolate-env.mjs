// Isolate the suites from the bundled document and the developer's home: the
// explicit config path is a file that does not exist and the profile snapshot
// directory is empty, so `loadConfig()` resolves the DSH defaults instead of
// `config/bundled.jsonc`. Import before preset/config.js or preset/preset.js.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = mkdtempSync(join(tmpdir(), 'omds-isolate-'));
process.env.OH_MY_DSH_SLIM_CONFIG = join(root, 'absent.json');
process.env.OH_MY_DSH_SLIM_PROFILE_DIR = join(root, 'absent-profile');
process.on('exit', () => rmSync(root, { recursive: true, force: true }));
