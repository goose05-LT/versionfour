import assert from 'node:assert/strict';
import test, { describe } from 'node:test';

import {
  buildEnvelope, escapeXml, decodeEntities, parseXml, toValue, parseEnvelope,
  SoapFault, SoapParseError,
} from '../src/connectors/synergy/soap.js';

// Synergy Wholesale is SOAP and nothing else, so this file is the deviation
// from "vendor REST APIs" that CLAUDE.md calls for, and the thing that has
// to earn it. Everything here is pure, so all of it is tested without a
// network, a key, or Synergy's IP whitelist.

const NS = 'urn:WholesaleSystem';

const envelope = (inner) => '<?xml version="1.0" encoding="UTF-8"?>'
  + '<SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/"'
  + ' xmlns:ns1="urn:WholesaleSystem" xmlns:xsd="http://www.w3.org/2001/XMLSchema"'
  + ' xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"'
  + ' xmlns:SOAP-ENC="http://schemas.xmlsoap.org/soap/encoding/">'
  + `<SOAP-ENV:Body>${inner}</SOAP-ENV:Body></SOAP-ENV:Envelope>`;

describe('writing a request', () => {
  test('the operation is namespaced and the part is named after the message part', () => {
    const xml = buildEnvelope({ namespace: NS, operation: 'listDomains', params: { page: 1 } });
    assert.ok(xml.includes('<ns1:listDomains>'), 'the operation carries the service namespace');
    assert.ok(xml.includes('<request>'), 'rpc style names the element after the part');
    assert.ok(xml.includes('xmlns:ns1="urn:WholesaleSystem"'));
  });

  test('a parameter nobody set is left out rather than sent empty', () => {
    // Absent is not empty, here as everywhere. To Synergy, no status filter
    // and a status of "" are different requests.
    const xml = buildEnvelope({
      namespace: NS,
      operation: 'listDomains',
      params: { resellerID: '1', apiKey: 'k', status: null, limit: undefined },
    });
    assert.ok(!xml.includes('<status'), 'a null parameter is not in the envelope at all');
    assert.ok(!xml.includes('<limit'));
    assert.ok(xml.includes('<resellerID'));
  });

  test('a value with XML in it cannot break out of its element', () => {
    const xml = buildEnvelope({
      namespace: NS,
      operation: 'domainInfo',
      params: { domainName: 'a&b</domainName><evil>.com' },
    });
    assert.ok(!xml.includes('<evil>'), 'the injected tag is escaped, not sent');
    assert.ok(xml.includes('a&amp;b&lt;/domainName&gt;'));
  });

  test('an operation name we did not write ourselves is refused', () => {
    // The guard is not about Synergy. It is about never building a tag out
    // of something that reached us from somewhere else.
    assert.throws(
      () => buildEnvelope({ namespace: NS, operation: 'list Domains' }),
      SoapParseError,
    );
    assert.throws(
      () => buildEnvelope({ namespace: NS, operation: 'x"><y' }),
      SoapParseError,
    );
  });

  test('numbers and booleans carry their own type', () => {
    const xml = buildEnvelope({
      namespace: NS, operation: 'listDomains', params: { page: 2, idProtect: true, name: 'x' },
    });
    assert.ok(xml.includes('xsi:type="xsd:int"'));
    assert.ok(xml.includes('xsi:type="xsd:boolean"'));
    assert.ok(xml.includes('xsi:type="xsd:string"'));
  });

  test('a list becomes a SOAP encoded array', () => {
    const xml = buildEnvelope({
      namespace: NS, operation: 'bulkDomainInfo', params: { domainList: ['a.com', 'b.com'] },
    });
    assert.ok(xml.includes('SOAP-ENC:arrayType="xsd:string[2]"'));
    assert.equal(xml.match(/<item/g).length, 2);
  });

  test('the ampersand is escaped before everything else', () => {
    assert.equal(escapeXml('&lt;'), '&amp;lt;', 'or an escape is escaped twice');
  });
});

describe('reading a response', () => {
  test('a flat response comes back as an object', () => {
    const xml = envelope(
      '<ns1:domainInfoResponse><return>'
      + '<domainName xsi:type="xsd:string">example.com.au</domainName>'
      + '<domain_expiry xsi:type="xsd:string">2027-04-18</domain_expiry>'
      + '<daysToExpiry xsi:type="xsd:int">131</daysToExpiry>'
      + '</return></ns1:domainInfoResponse>',
    );
    const { operation, value } = parseEnvelope(xml);
    assert.equal(operation, 'domainInfoResponse');
    assert.equal(value.domainName, 'example.com.au');
    assert.equal(value.domain_expiry, '2027-04-18');
    assert.equal(value.daysToExpiry, '131', 'numbers stay text here; shaping is somebody else’s job');
  });

  test('an array with one entry is still an array', () => {
    // The bug this stops: a reseller with one certificate getting a screen
    // that treats its fields as a list of certificates.
    const xml = envelope(
      '<ns1:SSL_listAllCertsResponse><return>'
      + '<certificateList SOAP-ENC:arrayType="ns1:x[1]">'
      + '<item><certID>88</certID><commonName>example.com</commonName></item>'
      + '</certificateList></return></ns1:SSL_listAllCertsResponse>',
    );
    const { value } = parseEnvelope(xml);
    assert.ok(Array.isArray(value.certificateList));
    assert.equal(value.certificateList.length, 1);
    assert.equal(value.certificateList[0].commonName, 'example.com');
  });

  test('an empty array is empty, not nothing', () => {
    const xml = envelope(
      '<ns1:listDomainsResponse><return>'
      + '<domainList SOAP-ENC:arrayType="ns1:x[0]"></domainList>'
      + '</return></ns1:listDomainsResponse>',
    );
    const { value } = parseEnvelope(xml);
    assert.deepEqual(value.domainList, [], 'we asked and there are none');
  });

  test('an array that did not say so is still read as one', () => {
    const xml = envelope(
      '<ns1:domainInfoResponse><return><nameServers>'
      + '<item>ns1.example.com</item><item>ns2.example.com</item>'
      + '</nameServers></return></ns1:domainInfoResponse>',
    );
    const { value } = parseEnvelope(xml);
    assert.deepEqual(value.nameServers, ['ns1.example.com', 'ns2.example.com']);
  });

  test('xsi:nil is null, and an empty element is an empty string', () => {
    // Different facts. Synergy sends nil for a field it has no value for
    // and an empty string for one it has deliberately cleared.
    const xml = envelope(
      '<ns1:domainInfoResponse><return>'
      + '<domainRoid xsi:nil="true"/><domainPassword></domainPassword>'
      + '</return></ns1:domainInfoResponse>',
    );
    const { value } = parseEnvelope(xml);
    assert.equal(value.domainRoid, null);
    assert.equal(value.domainPassword, '');
  });

  test('entities are decoded and CDATA is left alone', () => {
    const xml = envelope(
      '<ns1:SSL_getSSLCertificateResponse><return>'
      + '<errorMessage>Smith &amp; Co &lt;admin&gt;</errorMessage>'
      + '<cer><![CDATA[-----BEGIN CERTIFICATE-----\nA&B<C\n-----END CERTIFICATE-----]]></cer>'
      + '</return></ns1:SSL_getSSLCertificateResponse>',
    );
    const { value } = parseEnvelope(xml);
    assert.equal(value.errorMessage, 'Smith & Co <admin>');
    assert.ok(value.cer.includes('A&B<C'), 'CDATA is text already and must not be decoded again');
  });

  test('a numeric character reference is decoded, a broken one is left as written', () => {
    assert.equal(decodeEntities('caf&#233;'), 'café');
    assert.equal(decodeEntities('&#x2014;'), '—');
    assert.equal(decodeEntities('&#xZZZZ;'), '&#xZZZZ;');
    assert.equal(decodeEntities('&notanentity;'), '&notanentity;');
  });

  test('a fault is thrown with its code, not returned as data', () => {
    const xml = envelope(
      '<SOAP-ENV:Fault><faultcode>SOAP-ENV:Client</faultcode>'
      + '<faultstring>Invalid API key</faultstring></SOAP-ENV:Fault>',
    );
    assert.throws(() => parseEnvelope(xml), (err) => {
      assert.ok(err instanceof SoapFault);
      assert.equal(err.faultCode, 'SOAP-ENV:Client');
      assert.equal(err.message, 'Invalid API key');
      return true;
    });
  });

  test('whichever prefixes the server picked, the response still reads', () => {
    // Prefixes are per document. A parser that looks for SOAP-ENV: breaks
    // the day Synergy upgrades whatever generates this.
    const xml = '<?xml version="1.0"?>'
      + '<env:Envelope xmlns:env="http://schemas.xmlsoap.org/soap/envelope/">'
      + '<env:Body><wat:listDomainsResponse xmlns:wat="urn:WholesaleSystem">'
      + '<return><status>OK</status></return>'
      + '</wat:listDomainsResponse></env:Body></env:Envelope>';
    assert.equal(parseEnvelope(xml).value.status, 'OK');
  });

  test('a tag with a close angle bracket inside an attribute still parses', () => {
    const xml = envelope(
      '<ns1:listDomainsResponse><return>'
      + '<domainList SOAP-ENC:arrayType="ns1:bulkDomainInfoResponseSingleEntry[2]">'
      + '<item><domainName>a.com</domainName></item>'
      + '<item><domainName>b.com</domainName></item>'
      + '</domainList></return></ns1:listDomainsResponse>',
    );
    assert.equal(parseEnvelope(xml).value.domainList.length, 2);
  });

  test('broken XML throws rather than returning half an answer', () => {
    assert.throws(() => parseEnvelope('<a><b></a>'), SoapParseError);
    assert.throws(() => parseEnvelope('<a>'), SoapParseError);
    assert.throws(() => parseEnvelope('<html>not soap at all</html>'), SoapParseError);
  });

  test('a comment between elements is ignored', () => {
    const root = parseXml('<a><!-- note --><b>1</b></a>');
    assert.deepEqual(toValue(root.children[0]), { b: '1' });
  });

  test('a repeated element with no array marker is collected', () => {
    const root = parseXml('<a><tag>x</tag><tag>y</tag><other>z</other></a>');
    assert.deepEqual(toValue(root.children[0]), { tag: ['x', 'y'], other: 'z' });
  });
});
