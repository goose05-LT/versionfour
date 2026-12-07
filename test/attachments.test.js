// What may be attached to a document.
//
// Pure tests, no database, because the whole point of putting these
// rules in domain/ is that the interesting failures are decidable from
// a filename and a handful of bytes. The ones that matter are the
// refusals: a platform that accepts a file it should not has already
// failed by the time anybody notices.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  checkUpload,
  cleanName,
  contentDisposition,
  sizeInWords,
  allowedInWords,
  ATTACHMENT_CONTENT_TYPES,
  MAX_ATTACHMENT,
} from '../src/domain/attachments.js';

// Real first bytes, padded. A signature plus nothing is still a file
// as far as these rules are concerned, and the rules are the subject.
const pdf = (size = 200) => Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(size)]);
const zip = (size = 200) => Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(size)]);
const png = (size = 200) => Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(size),
]);
const webp = () => Buffer.concat([
  Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(100),
]);

describe('what may be attached', () => {
  it('takes a PDF that really is one', () => {
    const result = checkUpload({ filename: 'Bourkes site diagram.pdf', bytes: pdf() });
    assert.equal(result.ok, true);
    assert.equal(result.contentType, 'application/pdf');
    assert.equal(result.filename, 'Bourkes site diagram.pdf');
  });

  it('takes the modern Office formats, which are all zips', () => {
    for (const [name, type] of [
      ['runbook.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
      ['cabling.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
      ['handover.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
      ['topology.vsdx', 'application/vnd.ms-visio.drawing'],
    ]) {
      const result = checkUpload({ filename: name, bytes: zip() });
      assert.equal(result.ok, true, `${name} should be allowed`);
      // The extension is what separates four formats with one
      // signature, which is the reason the extension decides.
      assert.equal(result.contentType, type);
    }
  });

  it('takes a config export as plain text', () => {
    const result = checkUpload({
      filename: 'edge-router.txt',
      bytes: Buffer.from('set firewall name WAN_IN default-action drop\n'),
    });
    assert.equal(result.ok, true);
    assert.equal(result.contentType, 'text/plain');
  });

  it('takes a WebP, which has its signature eight bytes in', () => {
    assert.equal(checkUpload({ filename: 'rack.webp', bytes: webp() }).ok, true);
  });

  // --- the refusals ---------------------------------------------------

  it('refuses SVG, which would run script on our origin', () => {
    const result = checkUpload({
      filename: 'diagram.svg',
      bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>x()</script></svg>'),
    });
    assert.equal(result.ok, false);
    assert.match(result.error, /not a kind of file this will hold/);
  });

  it('refuses HTML, for the same reason', () => {
    const result = checkUpload({ filename: 'report.html', bytes: Buffer.from('<h1>hi</h1>') });
    assert.equal(result.ok, false);
  });

  it('refuses an archive, because a zip is a question about what is inside it', () => {
    // Byte-identical to a .docx. The extension is the whole difference,
    // which is why an allow list of extensions is the control and the
    // signature is only a corroboration.
    assert.equal(checkUpload({ filename: 'everything.zip', bytes: zip() }).ok, false);
  });

  it('refuses an executable', () => {
    assert.equal(checkUpload({ filename: 'setup.exe', bytes: Buffer.from('MZ\x90\x00') }).ok, false);
  });

  it('refuses legacy Office, which is an OLE file that could be anything', () => {
    const ole = Buffer.concat([
      Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(100),
    ]);
    assert.equal(checkUpload({ filename: 'old.doc', bytes: ole }).ok, false);
    assert.equal(checkUpload({ filename: 'old.xls', bytes: ole }).ok, false);
  });

  it('refuses a file with no extension, because nothing then decides what it is', () => {
    const result = checkUpload({ filename: 'README', bytes: pdf() });
    assert.equal(result.ok, false);
    assert.match(result.error, /no extension/);
  });

  // The one that matters most: the name says one thing and the bytes
  // say another. An allow list keyed only on extension would take this.
  it('refuses something renamed to get past the list', () => {
    const result = checkUpload({
      filename: 'invoice.pdf',
      bytes: Buffer.from('MZ\x90\x00 this is an executable'),
    });
    assert.equal(result.ok, false);
    assert.match(result.error, /named \.pdf but its contents are not PDF/);
  });

  it('refuses a .docx that is not a zip', () => {
    assert.equal(checkUpload({ filename: 'notes.docx', bytes: pdf() }).ok, false);
  });

  it('refuses a .txt full of binary', () => {
    const result = checkUpload({
      filename: 'config.txt',
      bytes: Buffer.from([0x48, 0x00, 0x49, 0x00, 0x00, 0x00]),
    });
    assert.equal(result.ok, false);
    assert.match(result.error, /not readable text/);
  });

  it('refuses an empty file', () => {
    const result = checkUpload({ filename: 'nothing.pdf', bytes: Buffer.alloc(0) });
    assert.equal(result.ok, false);
    assert.match(result.error, /arrived empty/);
  });

  it('refuses one over the limit, and says what to do instead', () => {
    const big = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(MAX_ATTACHMENT)]);
    const result = checkUpload({ filename: 'scan.pdf', bytes: big });
    assert.equal(result.ok, false);
    assert.match(result.error, /over 25 MB/);
  });

  it('takes one exactly on the limit', () => {
    const exact = Buffer.alloc(MAX_ATTACHMENT);
    Buffer.from('%PDF-1.7\n').copy(exact);
    assert.equal(checkUpload({ filename: 'scan.pdf', bytes: exact }).ok, true);
  });

  it('is not fooled by the case of the extension', () => {
    assert.equal(checkUpload({ filename: 'DIAGRAM.PDF', bytes: pdf() }).ok, true);
  });

  it('reads the last extension, not the first', () => {
    // "quote.pdf.exe" is the oldest trick there is.
    assert.equal(checkUpload({ filename: 'quote.pdf.exe', bytes: pdf() }).ok, false);
  });
});

describe('the name a file keeps', () => {
  it('keeps what a person actually typed', () => {
    assert.equal(cleanName('Bourkes - rack layout (2026).pdf'), 'Bourkes - rack layout (2026).pdf');
  });

  it('takes the path off, because a name is not a path', () => {
    assert.equal(cleanName('C:\\Users\\glyn\\Desktop\\plan.pdf'), 'plan.pdf');
    assert.equal(cleanName('/etc/passwd'), 'passwd');
  });

  it('cannot be walked up out of', () => {
    assert.equal(cleanName('../../../../etc/shadow'), 'shadow');
    assert.equal(cleanName('..'), 'attachment');
  });

  it('drops the quotes and controls that would end a header early', () => {
    const name = cleanName('we"ird\r\nname.pdf');
    assert.ok(!name.includes('"'));
    assert.ok(!name.includes('\r'));
    assert.ok(!name.includes('\n'));
  });

  it('falls back rather than returning nothing', () => {
    assert.equal(cleanName(''), 'attachment');
    assert.equal(cleanName(null), 'attachment');
    assert.equal(cleanName('???'), 'attachment');
  });

  it('does not run away to any length', () => {
    assert.ok(cleanName(`${'a'.repeat(500)}.pdf`).length <= 160);
  });
});

describe('handing a file back', () => {
  it('is always an attachment, never something to render here', () => {
    assert.match(contentDisposition('diagram.pdf'), /^attachment; /);
    // Including the pictures. Nothing a person uploaded renders on
    // this origin, which is the reason SVG is refused at all.
    assert.match(contentDisposition('rack.png'), /^attachment; /);
  });

  it('spells the name twice, so accents survive and old clients cope', () => {
    const header = contentDisposition('Café plan.pdf');
    assert.match(header, /filename="Caf_ plan\.pdf"/);
    assert.match(header, /filename\*=UTF-8''Caf%C3%A9%20plan\.pdf/);
  });

  it('cannot be escaped out of by the filename', () => {
    const header = contentDisposition('a".pdf');
    // One pair of quotes around the ASCII name and no more.
    assert.equal(header.split('"').length - 1, 2);
  });
});

describe('what the screen says', () => {
  it('names the families, not the content types', () => {
    assert.equal(allowedInWords(), 'PDF, Word, Excel, PowerPoint, Visio, CSV, plain text and images');
  });

  it('never promises a format the database would refuse', () => {
    // The migration repeats this list as a check constraint. If the
    // two drift, a file passes every rule in the application and the
    // insert fails with a constraint name nobody should be shown.
    assert.equal(ATTACHMENT_CONTENT_TYPES.length, 11);
    for (const type of ATTACHMENT_CONTENT_TYPES) {
      assert.match(type, /^(application|text|image)\//);
    }
    assert.ok(!ATTACHMENT_CONTENT_TYPES.includes('image/svg+xml'));
    assert.ok(!ATTACHMENT_CONTENT_TYPES.includes('text/html'));
  });

  it('rounds a size the way a person would read it', () => {
    assert.equal(sizeInWords(400), '400 bytes');
    assert.equal(sizeInWords(1536), '2 KB');
    assert.equal(sizeInWords(5 * 1024 * 1024), '5.0 MB');
    assert.equal(sizeInWords('nonsense'), '');
  });
});
