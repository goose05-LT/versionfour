// node --check over every file we own. The syntax gate that runs before a
// commit, and the thing that catches a file nothing imports yet.

import { execFile } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const ROOT = fileURLToPath(new URL('../', import.meta.url));
const ROOTS = ['src', 'test', 'scripts', 'public'];
const SKIP = new Set(['node_modules', '.git', 'coverage']);

async function* walk(dir) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT') return;
    throw err;
  }
  for (const entry of entries) {
    if (SKIP.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      yield* walk(full);
    } else if (entry.name.endsWith('.js')) {
      yield full;
    }
  }
}

const files = [];
for (const root of ROOTS) {
  for await (const file of walk(path.join(ROOT, root))) files.push(file);
}
files.sort();

const failures = [];
const BATCH = 8;
for (let i = 0; i < files.length; i += BATCH) {
  const batch = files.slice(i, i + BATCH);
  const results = await Promise.allSettled(
    batch.map((file) => run(process.execPath, ['--check', file])),
  );
  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      failures.push({ file: batch[index], message: result.reason.stderr ?? result.reason.message });
    }
  });
}

const relative = (file) => path.relative(ROOT, file).split(path.sep).join('/');

if (failures.length > 0) {
  for (const failure of failures) {
    console.error(`FAIL ${relative(failure.file)}`);
    console.error(failure.message.trim());
  }
  console.error(`\n${failures.length} of ${files.length} files failed node --check`);
  process.exit(1);
}

console.log(`ok, ${files.length} files pass node --check`);
