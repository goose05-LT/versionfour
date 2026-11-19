// Pure: decide what a migration run should do, given the files on disk and
// the rows already in schema_migrations. No filesystem, no database.

const NAME_PATTERN = /^(\d{3,})_[a-z0-9_]+\.sql$/;

export function parseMigrationName(filename) {
  const match = NAME_PATTERN.exec(filename);
  if (!match) return null;
  return { filename, version: Number.parseInt(match[1], 10) };
}

// files:   [{ filename, checksum }]
// applied: [{ filename, checksum }]
// Returns { pending, changed, unknown, ordered }
//   pending: files not yet applied, in version order
//   changed: files that were applied and whose checksum no longer matches
//   unknown: applied rows with no file on disk
export function planMigrations(files, applied) {
  const problems = [];
  const parsed = [];

  for (const file of files) {
    const meta = parseMigrationName(file.filename);
    if (!meta) {
      problems.push(`${file.filename} is not named NNN_name.sql`);
      continue;
    }
    parsed.push({ ...meta, checksum: file.checksum });
  }

  const byVersion = new Map();
  for (const file of parsed) {
    const clash = byVersion.get(file.version);
    if (clash) {
      problems.push(`${file.filename} and ${clash.filename} share version ${file.version}`);
      continue;
    }
    byVersion.set(file.version, file);
  }

  const ordered = [...byVersion.values()].sort((a, b) => a.version - b.version);
  const appliedByName = new Map(applied.map((row) => [row.filename, row.checksum]));

  const changed = [];
  const pending = [];
  for (const file of ordered) {
    if (!appliedByName.has(file.filename)) {
      pending.push(file);
      continue;
    }
    if (appliedByName.get(file.filename) !== file.checksum) {
      changed.push(file);
    }
  }

  const onDisk = new Set(ordered.map((f) => f.filename));
  const unknown = applied.map((row) => row.filename).filter((name) => !onDisk.has(name));

  // Migrations are append only. A pending file that sorts before an applied
  // one means somebody slotted a migration into the middle of history.
  const highestApplied = ordered
    .filter((f) => appliedByName.has(f.filename))
    .reduce((max, f) => Math.max(max, f.version), 0);
  const outOfOrder = pending.filter((f) => f.version < highestApplied);

  return { ordered, pending, changed, unknown, outOfOrder, problems };
}

// Turns a plan into the reason the process should refuse to boot, or null.
export function refusalReason(plan) {
  if (plan.problems.length > 0) {
    return `Migration files are not usable: ${plan.problems.join('; ')}`;
  }
  if (plan.changed.length > 0) {
    const names = plan.changed.map((f) => f.filename).join(', ');
    return `Applied migrations changed on disk: ${names}. Migrations are append only, so fix this with a new migration rather than an edit.`;
  }
  if (plan.outOfOrder.length > 0) {
    const names = plan.outOfOrder.map((f) => f.filename).join(', ');
    return `Migrations would apply out of order: ${names} sorts before migrations that already ran.`;
  }
  return null;
}
