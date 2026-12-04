// Has our copy of the shared design system drifted.
//
// The system lives in a repository of its own beside this one, and
// `public/vendor/` is a copy of it. Two copies of a stylesheet in two
// products will disagree within a quarter, and the one nobody is
// looking at is the stale one, so `npm run check` asks.
//
// Not fatal when the system is not on this machine. A fresh clone of
// VersionFour alone must still pass its own checks, and a check that
// cannot run says so rather than passing quietly: absent is not the
// same as matching, and the line below is the difference.

import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const app = resolve(here, '..');
const system = resolve(app, '..', 'lindentech-ui');
const sync = join(system, 'sync.js');

if (!existsSync(sync)) {
  console.log('design system NOT CHECKED: lindentech-ui is not beside this repository.');
  console.log(`  looked in ${system}`);
  console.log('  public/vendor/ may be stale and nothing here can tell.');
  process.exit(0);
}

const run = spawnSync(process.execPath, [sync, app, '--check'], { stdio: 'inherit' });
process.exit(run.status ?? 1);
