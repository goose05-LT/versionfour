// What may be attached to a document, and what may not.
//
// Pure: no database, no network, no Express. Deciding what a file
// actually is, is the part most likely to be wrong and the part
// hardest to see going wrong in production, so it is here and it is
// tested without standing anything up.
//
// --- why an allow list, and why the extension decides ------------------
//
// Migration 043 drew the line at pictures: "A documentation platform
// that accepts any file is a file share, and a file share is a
// different product with different rules about what may be in it."
// Glyn moved that line on 07/12/2026 and said where to: a named allow
// list, not a deny list. The difference matters. A deny list is a
// promise to have thought of everything, renewed every time a browser
// learns a new trick. An allow list is a promise about a dozen formats
// we chose.
//
// The content-type header is not consulted. The browser sets it from
// the operating system's own guess, and anybody posting directly sets
// it to whatever they like, so it is an opinion from the other side of
// the boundary. The extension picks the entry, the bytes have to agree
// with it, and the content type that comes back out of here is ours.
//
// Left out on purpose:
//
//   SVG and HTML    both run script, and they would run it on our
//                   origin, holding a signed-in session for every
//                   client in the platform.
//   Archives        a zip is a question about what is inside it, and
//                   nothing here can answer it.
//   Executables     not documentation under any reading.
//   Legacy Office   .doc and .xls are OLE compound files, which carry
//                   macros and cannot be told apart from .msg or an
//                   installer by their first four bytes. Save as the
//                   modern format, which is a zip we can recognise.
//
// Adding a format is a line in CATALOGUE and a line in the migration's
// check constraint. It is meant to be a decision, not a reflex.

// 25 MB. A Visio drawing of a real site, or a scanned contract, clears
// 5 MB without being unreasonable, and the image limit of 5 MB would
// have sent people back to emailing them. The ceiling is here, in the
// route, and again as a check constraint, because the one place it
// must not be enforced is only in the browser.
export const MAX_ATTACHMENT = 25 * 1024 * 1024;

// Every zip-based format starts the same way, because every one of
// them is a zip. The extension is what tells a .docx from a .vsdx, and
// this only says "that is at least a zip and not a PDF renamed".
const ZIP = [0x50, 0x4b, 0x03, 0x04];

const CATALOGUE = [
  {
    ext: 'pdf',
    contentType: 'application/pdf',
    label: 'PDF',
    family: 'PDF',
    // "%PDF-"
    magic: [0x25, 0x50, 0x44, 0x46, 0x2d],
  },
  {
    ext: 'docx',
    contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    label: 'Word document',
    family: 'Word',
    magic: ZIP,
  },
  {
    ext: 'xlsx',
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    label: 'Excel workbook',
    family: 'Excel',
    magic: ZIP,
  },
  {
    ext: 'pptx',
    contentType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    label: 'PowerPoint deck',
    family: 'PowerPoint',
    magic: ZIP,
  },
  {
    ext: 'vsdx',
    contentType: 'application/vnd.ms-visio.drawing',
    label: 'Visio drawing',
    family: 'Visio',
    magic: ZIP,
  },
  {
    ext: 'csv',
    contentType: 'text/csv',
    label: 'CSV',
    family: 'CSV',
    text: true,
  },
  {
    ext: 'txt',
    contentType: 'text/plain',
    label: 'Text file',
    family: 'plain text',
    text: true,
  },
  // The picture formats, the same four migration 043 allows. A
  // screenshot pasted into the prose and a photo of a rack hanging off
  // the document are both legitimate, and which one somebody wants is
  // their call rather than a rule about file formats.
  {
    ext: 'png',
    contentType: 'image/png',
    label: 'PNG image',
    family: 'images',
    magic: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  },
  {
    ext: 'jpg',
    contentType: 'image/jpeg',
    label: 'JPEG image',
    family: 'images',
    magic: [0xff, 0xd8, 0xff],
  },
  {
    ext: 'jpeg',
    contentType: 'image/jpeg',
    label: 'JPEG image',
    family: 'images',
    magic: [0xff, 0xd8, 0xff],
  },
  {
    ext: 'gif',
    contentType: 'image/gif',
    label: 'GIF image',
    family: 'images',
    // "GIF8", which covers 87a and 89a and nothing else.
    magic: [0x47, 0x49, 0x46, 0x38],
  },
  {
    ext: 'webp',
    contentType: 'image/webp',
    label: 'WebP image',
    family: 'images',
    // "RIFF", then four bytes of length, then "WEBP".
    magic: [0x52, 0x49, 0x46, 0x46],
    magicAt8: [0x57, 0x45, 0x42, 0x50],
  },
];

// The content types this will ever store. The route hands this to the
// body parser and the migration repeats it as a check constraint, so
// the list is written once and agreed in three places.
export const ATTACHMENT_CONTENT_TYPES = [
  ...new Set(CATALOGUE.map((entry) => entry.contentType)),
];

// For the screen: what somebody is allowed to drop, in their words
// rather than ours. Sorted so the sentence does not reshuffle itself
// between page loads.
export const ATTACHMENT_EXTENSIONS = CATALOGUE.map((entry) => entry.ext);

// Said the way a person would say it: the family, not the eleven
// content types underneath it. "Word" rather than "Word document,
// .docx, application/vnd.openxmlformats-...", which is true and
// unreadable.
export function allowedInWords() {
  const families = [...new Set(CATALOGUE.map((entry) => entry.family))];
  const last = families.pop();
  return `${families.join(', ')} and ${last}`;
}

// The extension, lower cased, with no dot. Empty when there is not one.
function extensionOf(filename) {
  const base = String(filename ?? '').split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return '';
  return base.slice(dot + 1).toLowerCase();
}

// A name safe to put in a Content-Disposition header and safe to land
// on a disk, without becoming unrecognisable to the person who chose
// it. Path separators go, because a name is not a path. Control
// characters and quotes go, because they are how a header is escaped
// out of. Everything else a person actually types stays.
export function cleanName(filename, { fallback = 'attachment' } = {}) {
  const base = String(filename ?? '').split(/[\\/]/).pop() ?? '';
  const stripped = [...base]
    .filter((ch) => {
      const code = ch.codePointAt(0);
      if (code < 0x20 || code === 0x7f) return false;
      return !'"\\/:*?<>|'.includes(ch);
    })
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    // A name that is only dots is how ".." gets somewhere it should
    // not. One that starts with one is merely hidden, which is rude
    // rather than dangerous, but neither is what anybody meant.
    .replace(/^\.+/, '')
    .trim();
  return stripped.slice(0, 160) || fallback;
}

function startsWith(bytes, magic, at = 0) {
  if (bytes.length < at + magic.length) return false;
  return magic.every((byte, index) => bytes[at + index] === byte);
}

// Text with no NUL in it and no invalid sequences. A .csv is the one
// kind here with no signature of its own, so this is the whole of what
// "that really is a text file" can mean.
function looksLikeText(bytes) {
  const head = bytes.subarray(0, 65536);
  for (const byte of head) if (byte === 0x00) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

// The whole decision, in one place.
//
// Returns either { ok: true, filename, contentType, label } with the
// content type decided here rather than claimed by the caller, or
// { ok: false, error } with a sentence a person can act on.
export function checkUpload({ filename, bytes } = {}) {
  if (!bytes || typeof bytes.length !== 'number' || bytes.length === 0) {
    return { ok: false, error: 'That file arrived empty.' };
  }
  if (bytes.length > MAX_ATTACHMENT) {
    return {
      ok: false,
      error: 'That file is over 25 MB. Put it where big files live and link to it instead.',
    };
  }

  const ext = extensionOf(filename);
  if (!ext) {
    return {
      ok: false,
      error: 'That file has no extension, so there is no telling what it is. Rename it and try again.',
    };
  }

  const entry = CATALOGUE.find((candidate) => candidate.ext === ext);
  if (!entry) {
    return {
      ok: false,
      error: `.${ext} is not a kind of file this will hold. It takes ${allowedInWords()}.`,
    };
  }

  if (entry.magic && !startsWith(bytes, entry.magic)) {
    return {
      ok: false,
      error: `That is named .${ext} but its contents are not ${entry.label}. Check it is the file you meant.`,
    };
  }
  if (entry.magicAt8 && !startsWith(bytes, entry.magicAt8, 8)) {
    return {
      ok: false,
      error: `That is named .${ext} but its contents are not ${entry.label}. Check it is the file you meant.`,
    };
  }
  if (entry.text && !looksLikeText(bytes)) {
    return {
      ok: false,
      error: `That is named .${ext} but it is not readable text. Check it is the file you meant.`,
    };
  }

  return {
    ok: true,
    filename: cleanName(filename, { fallback: `attachment.${ext}` }),
    contentType: entry.contentType,
    label: entry.label,
  };
}

// The Content-Disposition header for handing one back.
//
// Always "attachment". Nothing a person uploaded is ever rendered on
// this origin, which is the whole reason SVG and HTML are not on the
// list above, and it would be a thin reason if the files that are on
// it were rendered anyway.
//
// Two spellings of the name, which is what RFC 6266 asks for: a plain
// ASCII one that every client understands, and a UTF-8 one that keeps
// the accents for the ones that do. cleanName has already taken out
// the quotes and backslashes that would end the header early.
export function contentDisposition(filename) {
  const name = cleanName(filename);
  const ascii = [...name]
    .map((ch) => (ch.codePointAt(0) < 0x80 ? ch : '_'))
    .join('');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

// For the list on screen. Whole numbers below a megabyte, because
// "847.3 KB" is three characters of false precision about a
// screenshot.
export function sizeInWords(size) {
  const bytes = Number(size);
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
