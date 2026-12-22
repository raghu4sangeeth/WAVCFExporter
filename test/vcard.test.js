'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { card, foldLine } = require('../src/vcard');

test('writes escaped vCard 3.0 with a folded embedded photo', () => {
  const image = Buffer.from([0xff, 0xd8, 0xff, ...Array(100).fill(42)]);
  const text = card({ name: 'Zoë, A;B\\C\nD', number: '+12025550123', photo: { type: 'JPEG', data: image } });
  assert.match(text, /^BEGIN:VCARD\r\nVERSION:3\.0\r\n/);
  assert.ok(text.includes('FN:Zoë\\, A\\;B\\\\C\\nD\r\n'));
  const unfolded = text.replace(/\r\n /g, '');
  assert.ok(unfolded.includes(`PHOTO;ENCODING=b;TYPE=JPEG:${image.toString('base64')}\r\n`));
  assert.ok(text.split('\r\n').every(line => Buffer.byteLength(line) <= 75));
  assert.match(text, /END:VCARD\r\n$/);
});

test('folds UTF-8 by octets without splitting code points', () => {
  const original = `FN:${'😀'.repeat(50)}`;
  const folded = foldLine(original);
  assert.equal(folded.replace(/\r\n /g, ''), original);
  assert.ok(folded.split('\r\n').every(line => Buffer.byteLength(line) <= 75));
});

test('rejects invalid numbers and photo types', () => {
  assert.throws(() => card({ name: 'Test', number: '123@lid' }), /Invalid international/);
  assert.throws(() => card({ name: 'Test', number: '+12025550123', photo: { type: 'GIF', data: Buffer.from('x') } }), /Invalid contact photo/);
});
