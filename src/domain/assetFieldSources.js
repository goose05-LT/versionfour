// Mapping a vendor's field onto one of ours. Pure: no database, no
// network.
//
// Everything here follows from a probe of the live Halo tenant on
// 24/11/2026, written up in docs/ASSETS.md. Halo numbers its fields rather
// than nesting them, declares a type as a single character, lists the same
// field twice on a type, and has a password field type that this product
// has deliberately not decided about yet.

import { coerceValue, keyFromLabel, uniqueKey } from './assetFields.js';

// Halo's codes, and what each one becomes here. A code nobody has seen is
// not an error and not a guess: it is offered as text, which is what a
// value nobody can interpret actually is.
export const HALO_TYPE_CODES = Object.freeze({
  X: { ours: 'text', means: 'text' },
  D: { ours: 'date', means: 'a date' },
  C: { ours: 'number', means: 'currency' },
  H: { ours: 'text', means: 'a link' },
  10: { ours: 'longtext', means: 'rich text' },
  V: { ours: 'text', means: 'a lookup list' },
  6: { ours: 'text', means: 'a lookup list' },
});

// Refused rather than hidden. A field somebody cannot see is one they
// assume is missing and ask for twice; a field they can see refused is an
// answer. The reason is the product's, not the vendor's.
export const REFUSED_CODES = Object.freeze({
  P: 'Halo stores this as a password. VersionFour does not hold client credentials yet, and importing one through a field mapping is how that decision gets taken by accident.',
});

export function refusalFor(typeCode) {
  return REFUSED_CODES[String(typeCode ?? '').trim()] ?? null;
}

export function ourTypeFor(typeCode) {
  const code = String(typeCode ?? '').trim();
  if (refusalFor(code)) return null;
  return HALO_TYPE_CODES[code]?.ours ?? 'text';
}

export function meansOf(typeCode) {
  const code = String(typeCode ?? '').trim();
  // A refused field still says what it holds. "text" next to a refusal
  // about passwords reads like the refusal is a mistake.
  if (refusalFor(code)) return 'a password';
  return HALO_TYPE_CODES[code]?.means ?? 'text';
}

// --- the vendor's catalogue --------------------------------------------------

function cleanLabel(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function idText(value) {
  if (value === null || value === undefined) return null;
  // Halo sends field ids as floats in the asset type payload: 117.0, not
  // 117. Both are the same field and both have to key the same row.
  const n = Number(value);
  if (Number.isFinite(n)) return String(Math.trunc(n));
  const text = String(value).trim();
  return text === '' ? null : text;
}

// One row per field, from a GET /AssetType/{id}?includedetails=true.
//
// Halo lists Serial Number at sequence 9 and again at 12 on
// WINDOWS_SERVER, with the same field id. The lower sequence wins, because
// that is where a person reading the Halo form would find it, and the key
// field slot is kept from whichever copy carries one.
export function catalogueFromHaloType(haloType) {
  const sourceTypeId = idText(haloType?.id);
  if (sourceTypeId === null) return [];

  const byFieldId = new Map();
  for (const raw of haloType?.fields ?? []) {
    const sourceFieldId = idText(raw?.field_id);
    const label = cleanLabel(raw?.field_name);
    if (sourceFieldId === null || label === '') continue;

    const slot = Number.parseInt(raw?.keyfield_id, 10);
    const row = {
      sourceTypeId,
      sourceFieldId,
      label,
      typeCode: cleanLabel(raw?.type) || null,
      sequence: Number.parseInt(raw?.sequence, 10) || 0,
      keyFieldSlot: slot >= 1 && slot <= 3 ? slot : null,
    };

    const seen = byFieldId.get(sourceFieldId);
    if (!seen) {
      byFieldId.set(sourceFieldId, row);
      continue;
    }
    // Keep the earlier one, but never lose a slot by keeping the copy that
    // happens not to carry it.
    const keep = row.sequence < seen.sequence ? row : seen;
    keep.keyFieldSlot = seen.keyFieldSlot ?? row.keyFieldSlot;
    byFieldId.set(sourceFieldId, keep);
  }

  return [...byFieldId.values()].sort((a, b) => a.sequence - b.sequence);
}

// What the mapping screen shows for one vendor field.
export function describeSourceField(row, { mappedToFieldKey = null } = {}) {
  const refused = refusalFor(row?.typeCode);
  return {
    sourceFieldId: row?.sourceFieldId ?? null,
    label: row?.label ?? '',
    typeCode: row?.typeCode ?? null,
    means: meansOf(row?.typeCode),
    // The three that arrive on the cheap list call. Worth saying on
    // screen, because mapping one of these costs nothing and mapping any
    // other field is a request per asset.
    free: row?.keyFieldSlot !== null && row?.keyFieldSlot !== undefined,
    keyFieldSlot: row?.keyFieldSlot ?? null,
    suggestedType: refused ? null : ourTypeFor(row?.typeCode),
    mappable: refused === null,
    refusedBecause: refused,
    mappedToFieldKey,
  };
}

// Adding a field from a vendor field in one step, which is the whole point
// of the screen: nobody wants to type "Serial Number" twice.
export function fieldFromSource(row, { taken = [] } = {}) {
  const refused = refusalFor(row?.typeCode);
  if (refused) return { ok: false, error: refused };
  const label = cleanLabel(row?.label);
  if (label === '') return { ok: false, error: 'That vendor field has no name' };
  const key = uniqueKey(label, taken);
  if (!key || keyFromLabel(label) === '') {
    return { ok: false, error: `"${label}" does not make a usable key` };
  }
  return {
    ok: true,
    field: { key, label: label.slice(0, 60), fieldType: ourTypeFor(row?.typeCode), options: [] },
  };
}

// --- values ------------------------------------------------------------------

// Halo sends a date as a full timestamp. Taking the day off the front is
// reading it, not guessing at it. Nothing else is normalised: an epoch in
// milliseconds sitting in a field Halo declares as text stays a failure,
// because inventing a date from it would be inventing something about a
// real client.
function normaliseRaw(fieldType, raw) {
  if (typeof raw !== 'string') return raw;
  const text = raw.trim();
  if (fieldType === 'date') {
    const match = /^(\d{4}-\d{2}-\d{2})T/.exec(text);
    if (match) return match[1];
  }
  return text;
}

// An import never fails because one of our fields is marked required. A
// required field is a rule for the person filling the form in, not a
// claim about what the vendor holds.
export function coerceImported(field, raw) {
  if (raw === null || raw === undefined) return { present: false };
  const text = typeof raw === 'string' ? raw.trim() : raw;
  // Halo omits the key on a field never set and sends an empty string on
  // one that was cleared. Both are absent here: there is no value to show,
  // and a blank that renders as a value is the lie this product exists to
  // avoid.
  if (text === '') return { present: false };

  const result = coerceValue(
    { ...field, required: false },
    normaliseRaw(field.fieldType, text),
  );
  if (result.ok) return { present: true, value: result.value, raw: String(text) };
  return { present: true, value: null, raw: String(text), problem: result.error };
}

// The values an import has for one asset, keyed by our field key.
//
// slotsByType: sourceTypeId -> Map(slot -> sourceFieldId), from the
//              catalogue. This is what turns key_field2 into a field id.
// sources:     the mappings for this asset's VersionFour type, each with
//              the field it fills.
export function importedFieldsFor(asset, { slotsByType = new Map(), sources = [] } = {}) {
  if (!asset || sources.length === 0) return {};

  const slots = slotsByType.get(String(asset.sourceTypeId ?? '')) ?? new Map();
  const valueByFieldId = new Map();
  for (const [slot, sourceFieldId] of slots) {
    const raw = asset.keyFields?.[slot];
    if (raw === null || raw === undefined) continue;
    valueByFieldId.set(String(sourceFieldId), raw);
  }
  // Anything the per-asset fetch has already put on the record. Nothing
  // sets this today; the key fields are what step one reads.
  for (const [sourceFieldId, raw] of Object.entries(asset.sourceFields ?? {})) {
    valueByFieldId.set(String(sourceFieldId), raw);
  }

  const out = {};
  for (const source of sources) {
    const raw = valueByFieldId.get(String(source.sourceFieldId));
    // Not fetched is not empty. A mapped field with nothing behind it is
    // absent from this object rather than present and null, so the screen
    // can tell "we did not read it" from "it is blank over there".
    if (raw === undefined) continue;
    const coerced = coerceImported(source.field, raw);
    if (!coerced.present) continue;
    out[source.field.key] = {
      value: coerced.value,
      raw: coerced.raw,
      source: source.source ?? 'halo',
      sourceFieldId: String(source.sourceFieldId),
      sourceLabel: source.sourceLabel ?? null,
      ...(coerced.problem ? { problem: coerced.problem } : {}),
    };
  }
  return out;
}

// What changed between two imported field maps, so the preview can say
// "3 assets have a different Model" rather than calling them unchanged.
export function importedFieldChanges(before = {}, after = {}) {
  const changes = [];
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  for (const key of [...keys].sort()) {
    const a = before?.[key]?.raw ?? null;
    const b = after?.[key]?.raw ?? null;
    if (a !== b) changes.push({ field: `field:${key}`, before: a, after: b });
  }
  return changes;
}

// Which value a person sees, and whether the two disagree. Hand written
// beats imported, always, and the disagreement is shown rather than
// resolved by whoever wrote last.
export function resolveFieldValue(field, { typed = {}, imported = {} } = {}) {
  const hasTyped = Object.prototype.hasOwnProperty.call(typed ?? {}, field.key)
    && typed[field.key] !== null && typed[field.key] !== undefined;
  const fromVendor = (imported ?? {})[field.key] ?? null;

  if (hasTyped) {
    const differs = fromVendor !== null
      && fromVendor.value !== null
      && String(fromVendor.value) !== String(typed[field.key]);
    return {
      value: typed[field.key],
      origin: 'typed',
      conflict: differs ? fromVendor : null,
      imported: fromVendor,
    };
  }
  if (fromVendor !== null) {
    return { value: fromVendor.value, origin: 'imported', conflict: null, imported: fromVendor };
  }
  return { value: null, origin: 'none', conflict: null, imported: null };
}
