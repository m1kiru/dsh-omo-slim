// Point OpenCode lookups at a temporary directory, never a developer's real
// ~/.config/opencode. Import before preset/config.js or preset/preset.js.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = mkdtempSync(join(tmpdir(), 'omds-isolate-'));
process.env.OPENCODE_CONFIG_DIR = join(root, 'opencode');
process.on('exit', () => rmSync(root, { recursive: true, force: true }));
