// What a field is, and what a value for one has to look like. Pure: no
// database, no network.
//
// Designed in docs/ASSETS.md. Six types and no more. The constraint is
// the point: a documentation platform fails by growing a field editor
// nobody can face, not by being unable to express something.

export const FIELD_TYPES = Object.freeze([
  { key: 'text', label: 'Text', hint: 'One line. A name, a reference, an address.' },
  { key: 'longtext', label: 'Long text', hint: 'Several lines. Notes, a procedure.' },
  { key: 'number', label: 'Number', hint: 'A count or a size. Not a phone number: that is text.' },
  { key: 'date', label: 'Date', hint: 'Renewal, expiry, last tested.' },
  { key: 'boolean', label: 'Yes or no', hint: 'Three states, because unanswered is not no.' },
  { key: 'select', label: 'Pick one', hint: 'From a list you write.' },
]);

const TYPE_KEYS = new Set(FIELD_TYPES.map((t) => t.key));

export const MAX_LABEL = 60;
export const MAX_OPTIONS = 40;

// A key is generated from the label once and then never changes, because
// it is what the value is stored under. Renaming "Expiry" to "Expires on"
// must not orphan every value already typed.
export function keyFromLabel(label) {
  const base = String(label ?? '')
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, ' ')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  // A label of nothing but punctuation would otherwise produce an empty
  // key, which would collide with the next one.
  return base === '' ? null : base;
}

// Makes a key unique against the ones a type already has, so two fields
// called "Notes" and "Notes!" do not fight over one slot.
export function uniqueKey(label, taken = []) {
  const base = keyFromLabel(label);
  if (base === null) return null;
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let n = 2; n < 100; n += 1) {
    const candidate = `${base}_${n}`;
    if (!used.has(candidate)) return candidate;
  }
  return null;
}

export function cleanOptions(options) {
  if (!Array.isArray(options)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of options) {
    const value = String(raw ?? '').replace(/\s+/g, ' ').trim();
    if (value === '' || seen.has(value.toLowerCase())) continue;
    seen.add(value.toLowerCase());
    out.push(value);
    if (out.length >= MAX_OPTIONS) break;
  }
  return out;
}

// What a person typed into the field editor, checked before it is saved.
export function validateField(input = {}, { taken = [] } = {}) {
  const label = String(input.label ?? '').replace(/\s+/g, ' ').trim();
  if (label === '') return { ok: false, error: 'A field needs a label' };
  if (label.length > MAX_LABEL) {
    return { ok: false, error: `A label is at most ${MAX_LABEL} characters` };
  }

  const fieldType = input.fieldType ?? 'text';
  if (!TYPE_KEYS.has(fieldType)) return { ok: false, error: 'That is not a field type' };

  const options = fieldType === 'select' ? cleanOptions(input.options) : [];
  if (fieldType === 'select' && options.length < 2) {
    return { ok: false, error: 'A pick list needs at least two choices' };
  }

  // Only on a new field. An existing one keeps the key it was given.
  const key = input.key ?? uniqueKey(label, taken);
  if (!key) return { ok: false, error: 'That label does not make a usable name' };

  return {
    ok: true,
    field: {
      key,
      label,
      fieldType,
      options,
      section: String(input.section ?? '').replace(/\s+/g, ' ').trim() || null,
      help: String(input.help ?? '').replace(/\s+/g, ' ').trim() || null,
      required: input.required === true,
      position: Number.isFinite(Number(input.position)) ? Number(input.position) : 0,
    },
  };
}

// One value, checked against its field. Returns the value to store, or
// why it cannot be stored.
//
// Empty is always allowed through as null unless the field is required.
// Absent is not empty, and a half filled form is the normal state of
// documentation rather than an error.
export function coerceValue(field, raw) {
  const blank = raw === null || raw === undefined || raw === '';
  if (blank) {
    if (field.required) return { ok: false, error: `${field.label} is required` };
    return { ok: true, value: null };
  }

  switch (field.fieldType) {
    case 'number': {
      const n = Number(raw);
      if (!Number.isFinite(n)) return { ok: false, error: `${field.label} has to be a number` };
      return { ok: true, value: n };
    }
    case 'date': {
      const text = String(raw).trim();
      // Stored as a plain date rather than a timestamp. A renewal is a
      // day, and putting a timezone on it invents precision.
      if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
        return { ok: false, error: `${field.label} has to be a date` };
      }
      const parsed = new Date(`${text}T00:00:00Z`);
      if (Number.isNaN(parsed.getTime())) {
        return { ok: false, error: `${field.label} is not a real date` };
      }
      // Rejects 2026-02-31, which parses into March and would otherwise
      // be stored as a day nobody typed.
      if (parsed.toISOString().slice(0, 10) !== text) {
        return { ok: false, error: `${field.label} is not a real date` };
      }
      return { ok: true, value: text };
    }
    case 'boolean': {
      if (raw === true || raw === 'true' || raw === 'yes') return { ok: true, value: true };
      if (raw === false || raw === 'false' || raw === 'no') return { ok: true, value: false };
      return { ok: false, error: `${field.label} has to be yes or no` };
    }
    case 'select': {
      const text = String(raw);
      if (!(field.options ?? []).includes(text)) {
        return { ok: false, error: `${text} is not one of the choices for ${field.label}` };
      }
      return { ok: true, value: text };
    }
    case 'longtext':
    case 'text':
    default: {
      const text = String(raw).trim();
      if (text.length > 20000) return { ok: false, error: `${field.label} is too long` };
      return { ok: true, value: text === '' ? null : text };
    }
  }
}

// A whole form. Never trust a computed value from the client: the browser
// sends what somebody typed, and this decides what is stored.
//
// A value for a field this type does not have is dropped rather than
// refused, because the usual cause is a field removed while a form was
// open, and losing the rest of somebody's typing over it would be worse.
export function validateValues(fields = [], submitted = {}) {
  const values = {};
  const problems = [];
  const dropped = [];

  const known = new Set(fields.map((f) => f.key));
  for (const key of Object.keys(submitted ?? {})) {
    if (!known.has(key)) dropped.push(key);
  }

  for (const field of fields) {
    const result = coerceValue(field, submitted?.[field.key]);
    if (!result.ok) {
      problems.push({ key: field.key, error: result.error });
      continue;
    }
    // A null is not stored. Absent means nobody has said, and writing
    // null for every blank field makes the record look answered.
    if (result.value !== null) values[field.key] = result.value;
  }

  return { ok: problems.length === 0, values, problems, dropped };
}

// For drawing. Fields with no section go first under no heading, because
// the common case is a type with four fields and nobody wanting to
// invent a word for them.
export function groupBySection(fields = []) {
  const order = [];
  const bySection = new Map();
  const sorted = [...fields].sort((a, b) => (a.position - b.position)
    || a.label.localeCompare(b.label));

  for (const field of sorted) {
    const name = field.section ?? null;
    if (!bySection.has(name)) {
      bySection.set(name, []);
      order.push(name);
    }
    bySection.get(name).push(field);
  }

  // The unnamed group first, whatever order the fields arrived in.
  order.sort((a, b) => (a === null ? -1 : (b === null ? 1 : 0)));
  return order.map((name) => ({ section: name, fields: bySection.get(name) }));
}

// Which of a type's fields are worth a column when a list is showing
// nothing but that type.
//
// Glyn, 08/12/2026, on the Bourkes domain list: "would be nice to have
// the registrar in the overview so you can see all domains at a glance."
//
// Generic rather than a Domain special case, because every type has the
// same problem: a list of twelve assets showing name, type, site and
// status tells you nothing a list of twelve names would not.
//
// Two rules, and neither is a guess:
//
//   position order    the order an administrator put the fields in on
//                     the type, which is already a statement about what
//                     matters most. Not alphabetical, not arbitrary
//
//   no long text      a table cell is one line, and a notes field or a
//                     list of nameservers in one is unreadable. They are
//                     on the record, one click away
const MAX_COLUMNS = 4;

export function listColumns(fields = [], limit = MAX_COLUMNS) {
  return [...fields]
    .filter((f) => f.fieldType !== 'longtext')
    .sort((a, b) => (a.position - b.position) || a.label.localeCompare(b.label))
    .slice(0, Math.max(0, limit));
}

// How many of a type's fields this asset has an answer for. The honest
// headline on a detail page: half documented and fully documented must
// not look the same.
export function completeness(fields = [], values = {}) {
  const total = fields.length;
  const answered = fields.filter((f) => {
    const v = values?.[f.key];
    return v !== null && v !== undefined && v !== '';
  }).length;
  return {
    total,
    answered,
    missingRequired: fields
      .filter((f) => f.required)
      .filter((f) => {
        const v = values?.[f.key];
        return v === null || v === undefined || v === '';
      })
      .map((f) => f.label),
  };
}
