// What an inclusion means, in sections of plain-text points.
//
// Pure. No database, no network, no markup.
//
// The rule that does the work here: an empty section is "nobody has written
// this down yet", and it must never read as "there is nothing in it". On an
// Out of scope section those are opposite facts, and the one that gets
// somebody into an argument on a Friday afternoon is the second.
//
// Points are plain text and are rendered as text. Nothing here is stored as
// HTML, so there is nothing to sanitise, and a technician cannot accidentally
// put a script tag into the map of every client's infrastructure.

// The two every inclusion has, in this order. They are always present, even
// when empty, so the screen can say they are empty rather than leaving the
// reader to assume.
export const DEFAULT_SECTIONS = [
  {
    key: 'included',
    title: "What's included",
    prompt: 'What we actually do. Business as usual, in the words you would say to a client.',
  },
  {
    key: 'out-of-scope',
    title: 'Out of scope',
    prompt: 'What this does not cover. The half that stops an argument later.',
  },
];

const MAX_POINTS = 50;
const MAX_POINT_LENGTH = 500;

function cleanText(value, limit = MAX_POINT_LENGTH) {
  if (typeof value !== 'string') return null;
  const trimmed = value.replace(/\s+/g, ' ').trim();
  if (!trimmed) return null;
  return trimmed.slice(0, limit);
}

// One point per line. Leading bullet characters are stripped, because
// somebody will paste a list that already has them and a screen full of
// "- - thing" is nobody's idea of documentation.
export function pointsFromText(raw) {
  if (typeof raw !== 'string') return [];
  return raw
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*[-*•·]+\s*/, ''))
    .map((line) => cleanText(line))
    .filter(Boolean)
    .slice(0, MAX_POINTS);
}

export function textFromPoints(points = []) {
  return points.join('\n');
}

function keyFor(title, index) {
  const slug = String(title ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return slug || `section-${index + 1}`;
}

// Always returns the two defaults first, then any custom sections, each with
// its points as an array. Safe against a body that is null, a string, an
// array, or something a future version wrote.
export function normaliseBody(body) {
  const raw = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const given = Array.isArray(raw.sections) ? raw.sections : [];

  const byKey = new Map();
  for (const section of given) {
    if (!section || typeof section !== 'object') continue;
    const key = cleanText(section.key, 60) ?? keyFor(section.title, byKey.size);
    byKey.set(key, section);
  }

  const sections = [];

  for (const preset of DEFAULT_SECTIONS) {
    const found = byKey.get(preset.key);
    byKey.delete(preset.key);
    sections.push({
      key: preset.key,
      title: cleanText(found?.title, 80) ?? preset.title,
      prompt: preset.prompt,
      intro: cleanText(found?.intro, 1000),
      points: normalisePoints(found?.points),
      fixed: true,
    });
  }

  let index = 0;
  for (const [key, section] of byKey) {
    sections.push({
      key,
      title: cleanText(section.title, 80) ?? keyFor(section.title, index),
      prompt: null,
      intro: cleanText(section.intro, 1000),
      points: normalisePoints(section.points),
      fixed: false,
    });
    index += 1;
  }

  return { sections };
}

function normalisePoints(points) {
  if (typeof points === 'string') return pointsFromText(points);
  if (!Array.isArray(points)) return [];
  return points.map((p) => cleanText(p)).filter(Boolean).slice(0, MAX_POINTS);
}

// What goes back into the jsonb column. The prompt and the fixed flag are
// rendering concerns and are not stored, so changing the wording of a prompt
// later does not mean rewriting every row.
export function bodyForStorage(body) {
  const { sections } = normaliseBody(body);
  // Every section is kept, empty ones included. A section somebody added and
  // has not filled in yet has to survive being saved, or they can never fill
  // it in; and an empty one is visible on the screen as unwritten, which is
  // the point.
  return {
    sections: sections.map((section) => ({
      key: section.key,
      title: section.title,
      intro: section.intro,
      points: section.points,
    })),
  };
}

export function sectionIsEmpty(section) {
  return !section.intro && section.points.length === 0;
}

// Enough to say, on the grid, whether anybody has explained this inclusion.
// An inclusion with a tick and no explanation is the row worth chasing.
export function describedness(body) {
  const { sections } = normaliseBody(body);
  const written = sections.filter((s) => !sectionIsEmpty(s));
  const included = sections.find((s) => s.key === 'included');
  const outOfScope = sections.find((s) => s.key === 'out-of-scope');

  return {
    sections: sections.length,
    written: written.length,
    points: sections.reduce((n, s) => n + s.points.length, 0),
    // Called out separately because these two are the ones that matter and
    // the second is the one everybody forgets.
    hasIncluded: Boolean(included && !sectionIsEmpty(included)),
    hasOutOfScope: Boolean(outOfScope && !sectionIsEmpty(outOfScope)),
    explained: written.length > 0,
  };
}

// A custom section somebody adds beyond the two defaults.
export function addSection(body, title) {
  const clean = cleanText(title, 80);
  if (!clean) {
    const err = new Error('a section needs a title');
    err.status = 400;
    throw err;
  }
  const { sections } = normaliseBody(body);
  const key = keyFor(clean, sections.length);
  if (sections.some((s) => s.key === key)) {
    const err = new Error('there is already a section with that name');
    err.status = 409;
    throw err;
  }
  return bodyForStorage({
    sections: [...sections, { key, title: clean, intro: null, points: [] }],
  });
}

export function removeSection(body, key) {
  if (DEFAULT_SECTIONS.some((s) => s.key === key)) {
    const err = new Error('what is included and what is out of scope cannot be removed');
    err.status = 400;
    throw err;
  }
  const { sections } = normaliseBody(body);
  return bodyForStorage({ sections: sections.filter((s) => s.key !== key) });
}

// Replace one section's contents, leaving the others alone.
export function setSection(body, key, { title, intro, points, text } = {}) {
  const { sections } = normaliseBody(body);
  const found = sections.find((s) => s.key === key);
  if (!found) {
    const err = new Error('no such section');
    err.status = 404;
    throw err;
  }

  const next = sections.map((section) => {
    if (section.key !== key) return section;
    return {
      ...section,
      // A fixed section keeps its name. Renaming "Out of scope" to something
      // else is how it stops being found.
      title: section.fixed ? section.title : (cleanText(title, 80) ?? section.title),
      intro: intro === undefined ? section.intro : cleanText(intro, 1000),
      // null is not an instruction. A caller sending text: null means it
      // has no text to give, not "replace the points with nothing", and
      // reading that as an instruction cost the points off seven plan
      // inclusions on 18/12/2026. Clearing is still available, with an
      // empty string, which is somebody typing nothing rather than
      // somebody saying nothing.
      points: text !== undefined && text !== null
        ? pointsFromText(text)
        : (points === undefined ? section.points : normalisePoints(points)),
    };
  });

  return bodyForStorage({ sections: next });
}
