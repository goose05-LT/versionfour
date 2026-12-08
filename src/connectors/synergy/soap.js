// SOAP, written by hand, because the alternative is a dependency.
//
// CLAUDE.md says vendor REST APIs and no vendor SDKs, and Synergy Wholesale
// offers neither a REST API nor anything but SOAP. So this is the deviation,
// and it is the smallest one available: "prefer a small file we own over a
// package". Everything here is pure. No fetch, no database, no clock. The
// transport is next door in synergyClient.js, and it is thin because this
// file does the part that is actually easy to get wrong.
//
// What Synergy's WSDL says, read on 08/12/2026 from
// https://api.synergywholesale.com/?wsdl rather than from their PDF:
//
//   style        rpc
//   use          encoded
//   namespace    urn:WholesaleSystem
//   soapAction   urn:WholesaleSystem#<operation>
//   endpoint     https://api.synergywholesale.com:443/server.php
//
// RPC encoded is the old style. It means one child element per message
// part, named after the part rather than after a schema element, and
// arrays that announce themselves with SOAP-ENC:arrayType instead of just
// repeating. Every Synergy operation has a single input part called
// "request" and a single output part called "return".
//
// The parser below handles exactly the subset this one API returns:
// elements, attributes, text, CDATA, comments, entities, xsi:nil and
// SOAP-ENC arrays. It is deliberately strict. A close tag that does not
// match its open tag throws, because a parser that guesses at broken XML
// hands you a plausible wrong answer, and this data ends up on a screen
// that tells somebody when a client's domain expires.

export class SoapFault extends Error {
  constructor(code, message, detail = null) {
    super(message || 'The SOAP service returned a fault');
    this.name = 'SoapFault';
    this.faultCode = code ?? null;
    this.detail = detail;
  }
}

export class SoapParseError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SoapParseError';
  }
}

// --- writing ----------------------------------------------------------------

// Order matters: the ampersand first, or every other replacement is then
// escaped again by it.
export function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// A name we are willing to put in a tag. Anything else is a bug in our own
// calling code rather than something to encode and hope.
const SAFE_NAME = /^[A-Za-z_][A-Za-z0-9_.-]*$/;

function xsiTypeOf(value) {
  if (typeof value === 'boolean') return 'xsd:boolean';
  if (typeof value === 'number') return Number.isInteger(value) ? 'xsd:int' : 'xsd:decimal';
  return 'xsd:string';
}

function member(name, value) {
  if (!SAFE_NAME.test(name)) {
    throw new SoapParseError(`${name} is not a usable element name`);
  }
  // Absent is not empty. A parameter nobody set is left out of the envelope
  // entirely rather than sent as an empty string, because to Synergy those
  // are different requests: no status filter at all is not a status of "".
  if (value === undefined || value === null) return '';
  if (Array.isArray(value)) {
    const items = value.map((entry) => member('item', entry)).join('');
    return `<${name} SOAP-ENC:arrayType="xsd:string[${value.length}]">${items}</${name}>`;
  }
  if (typeof value === 'object') {
    const inner = Object.entries(value).map(([key, entry]) => member(key, entry)).join('');
    return `<${name}>${inner}</${name}>`;
  }
  const text = typeof value === 'boolean' ? (value ? 'true' : 'false') : String(value);
  return `<${name} xsi:type="${xsiTypeOf(value)}">${escapeXml(text)}</${name}>`;
}

// The whole envelope for one call.
//
// Never log the return value. For every Synergy operation the params carry
// the API key, and that key reads every domain and every certificate in the
// account.
export function buildEnvelope({ namespace, operation, part = 'request', params = {} }) {
  if (!SAFE_NAME.test(operation)) {
    throw new SoapParseError(`${operation} is not a usable operation name`);
  }
  return '<?xml version="1.0" encoding="UTF-8"?>'
    + '<SOAP-ENV:Envelope'
    + ' xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/"'
    + ' xmlns:SOAP-ENC="http://schemas.xmlsoap.org/soap/encoding/"'
    + ' xmlns:xsd="http://www.w3.org/2001/XMLSchema"'
    + ' xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"'
    + ` xmlns:ns1="${escapeXml(namespace)}"`
    + ' SOAP-ENV:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">'
    + '<SOAP-ENV:Body>'
    + `<ns1:${operation}>`
    + member(part, params)
    + `</ns1:${operation}>`
    + '</SOAP-ENV:Body>'
    + '</SOAP-ENV:Envelope>';
}

// --- reading ----------------------------------------------------------------

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: ' ',
};

export function decodeEntities(text) {
  return String(text).replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (whole, body) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X'
        ? Number.parseInt(body.slice(2), 16)
        : Number.parseInt(body.slice(1), 10);
      // An unparseable or out of range reference is left exactly as
      // written, rather than turned into a replacement character that
      // would then look like real content.
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return whole;
      try {
        return String.fromCodePoint(code);
      } catch {
        return whole;
      }
    }
    const named = NAMED_ENTITIES[body];
    return named === undefined ? whole : named;
  });
}

// The local part of a qualified name: SOAP-ENC:Array is Array, and
// ns1:listDomainsResponse is listDomainsResponse. Prefixes are chosen per
// document and no two servers agree on them, so nothing here may depend on
// which prefix a server happened to pick.
function localName(name) {
  const colon = name.indexOf(':');
  return colon < 0 ? name : name.slice(colon + 1);
}

function parseAttributes(source) {
  const attrs = {};
  const re = /([A-Za-z_][A-Za-z0-9_.:-]*)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let m = re.exec(source);
  while (m) {
    attrs[m[1]] = decodeEntities(m[3] ?? m[4] ?? '');
    m = re.exec(source);
  }
  return attrs;
}

// Where this tag ends. Not indexOf('>'), because an attribute value may hold
// one: arrayType="tns:x[2]" is harmless but a fault string is not.
function tagEnd(xml, from) {
  let quote = null;
  for (let i = from + 1; i < xml.length; i += 1) {
    const ch = xml[i];
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === '\'') { quote = ch; continue; }
    if (ch === '>') return i;
  }
  return -1;
}

export function parseXml(xml) {
  const root = { name: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  let i = 0;

  while (i < xml.length) {
    const lt = xml.indexOf('<', i);
    if (lt < 0) {
      stack[stack.length - 1].text += decodeEntities(xml.slice(i));
      break;
    }
    if (lt > i) stack[stack.length - 1].text += decodeEntities(xml.slice(i, lt));

    if (xml.startsWith('<!--', lt)) {
      const end = xml.indexOf('-->', lt);
      if (end < 0) throw new SoapParseError('an XML comment is never closed');
      i = end + 3;
      continue;
    }
    if (xml.startsWith('<![CDATA[', lt)) {
      const end = xml.indexOf(']]>', lt);
      if (end < 0) throw new SoapParseError('a CDATA section is never closed');
      // Raw. Entities inside CDATA are text, which is the whole point of
      // it, and certificate bodies arrive this way.
      stack[stack.length - 1].text += xml.slice(lt + 9, end);
      i = end + 3;
      continue;
    }
    if (xml.startsWith('<?', lt) || xml.startsWith('<!', lt)) {
      const end = tagEnd(xml, lt);
      if (end < 0) throw new SoapParseError('a declaration is never closed');
      i = end + 1;
      continue;
    }

    const end = tagEnd(xml, lt);
    if (end < 0) throw new SoapParseError('an XML tag is never closed');
    const raw = xml.slice(lt + 1, end);

    if (raw[0] === '/') {
      const closing = raw.slice(1).trim();
      const open = stack.pop();
      if (stack.length < 1 || open.name !== closing) {
        throw new SoapParseError(`</${closing}> closes <${open?.name ?? 'nothing'}>`);
      }
      i = end + 1;
      continue;
    }

    const selfClosing = raw.endsWith('/');
    const inner = selfClosing ? raw.slice(0, -1) : raw;
    const space = inner.search(/\s/);
    const node = {
      name: space < 0 ? inner : inner.slice(0, space),
      attrs: space < 0 ? {} : parseAttributes(inner.slice(space)),
      children: [],
      text: '',
    };
    stack[stack.length - 1].children.push(node);
    if (!selfClosing) stack.push(node);
    i = end + 1;
  }

  if (stack.length !== 1) {
    throw new SoapParseError(`<${stack[stack.length - 1].name}> is never closed`);
  }
  return root;
}

function attr(node, wanted) {
  for (const [key, value] of Object.entries(node.attrs)) {
    if (localName(key) === wanted) return value;
  }
  return undefined;
}

// One element as a JavaScript value.
//
// An array is an array even with one entry in it, and an empty one is [],
// never null. "We asked and there are none" and "we never asked" are
// different facts, and the screens above this say which.
export function toValue(node) {
  if (attr(node, 'nil') === 'true') return null;
  if (attr(node, 'arrayType') !== undefined) return node.children.map(toValue);

  if (node.children.length === 0) return node.text;

  // An array that did not bother to say so. Synergy returns these for
  // nameServers among others.
  if (node.children.every((child) => localName(child.name) === 'item')) {
    return node.children.map(toValue);
  }

  const out = {};
  for (const child of node.children) {
    const key = localName(child.name);
    const value = toValue(child);
    if (Object.hasOwn(out, key)) {
      if (!Array.isArray(out[key])) out[key] = [out[key]];
      out[key].push(value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

function findChild(node, wanted) {
  return node.children.find((child) => localName(child.name) === wanted);
}

// The response, as the one value the operation returned.
//
// Throws SoapFault for a fault, which is a thing the service said rather
// than a thing that went wrong on the way, so it carries the fault code.
export function parseEnvelope(xml, { part = 'return' } = {}) {
  const root = parseXml(xml);
  const envelope = findChild(root, 'Envelope');
  if (!envelope) throw new SoapParseError('the response has no SOAP envelope');
  const body = findChild(envelope, 'Body');
  if (!body) throw new SoapParseError('the SOAP envelope has no body');

  const fault = findChild(body, 'Fault');
  if (fault) {
    const value = toValue(fault);
    throw new SoapFault(
      value?.faultcode ?? null,
      value?.faultstring ?? null,
      value?.detail ?? null,
    );
  }

  const response = body.children[0];
  if (!response) throw new SoapParseError('the SOAP body is empty');

  const returned = findChild(response, part);
  return {
    operation: localName(response.name),
    value: returned ? toValue(returned) : toValue(response),
  };
}
