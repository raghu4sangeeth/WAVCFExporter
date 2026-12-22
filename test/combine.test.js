'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { prepareCombine, finishCombine } = require('../src/combine');
const { parseCards } = require('../src/merge');

const card = (name, fields = [], version = '3.0') => [
  'BEGIN:VCARD', `VERSION:${version}`, `FN:${name}`, ...fields, 'END:VCARD', ''
].join('\r\n');
const input = (text, name = 'contacts.vcf') => ({ text, name });
const keep = state => state.groups.map(group => ({ id: group.id, action: 'keep' }));

test('combines five files without changing unique records or matching names alone', () => {
  const inputs = [
    input(card('Same name', ['EMAIL:first@example.test', 'X-CUSTOM:keep\r\n this'])),
    input(card('Same name', ['EMAIL:second@example.test'])),
    input(card('No identifiers')),
    input(card('v4', ['TEL;VALUE=uri:tel:+442079460123'], '4.0')),
    input(`\uFEFF${card('Fifth')}`)
  ];
  const state = prepareCombine(inputs);
  assert.equal(state.preview.total, 5);
  assert.equal(state.preview.unique, 5);
  assert.equal(state.groups.length, 0);
  const result = finishCombine(state, []);
  assert.equal(result.vcf, inputs.map(item => item.text.replace(/^\uFEFF/, '')).join(''));
  assert.equal(result.exported, 5);
  assert.throws(() => prepareCombine([...inputs, inputs[0]]), /five VCF/);
  assert.throws(() => prepareCombine([]), /five VCF/);
});

test('reviews connected phone, email and UID groups without dropping unrelated contacts or extensions', () => {
  const state = prepareCombine([input(
    card('A', ['TEL:2025550123', 'EMAIL:First@EXAMPLE.test']) +
    card('B', ['TEL:tel:%2B12025550123', 'EMAIL:other@example.test']) +
    card('C', ['EMAIL:OTHER@example.test', 'UID:shared-uid']) +
    card('D', ['UID:shared-uid']) +
    card('Extension one', ['TEL:+442079460123 ext. 1']) +
    card('Extension two', ['TEL:+442079460123 ext. 2'])
  )], 'US');
  assert.deepEqual(state.groups.map(group => group.indices), [[0, 1, 2, 3]]);
  assert.equal(state.preview.unique, 2);
  assert.equal(finishCombine(state, keep(state)).exported, 6);
  const merged = finishCombine(state, [{ id: 0, action: 'merge', primary: 2 }]);
  assert.equal(merged.exported, 3);
  assert.equal(merged.removed, 3);
  assert.match(merged.vcf, /FN:C/);
  assert.doesNotMatch(merged.vcf, /FN:A\r|FN:B\r|FN:D\r/);
  assert.throws(() => prepareCombine([input(card('A'))], 'invalid'), /country code/);
});

test('approved merging keeps primary single values and unions fields with noncolliding Apple labels', () => {
  const first = card('First', [
    'UID:first', 'BDAY:1990-01-01', 'item1.TEL;TYPE=CELL:+12025550123',
    'item1.X-ABLabel:Personal', 'NOTE:first note', 'X-UNKNOWN:untouched',
    'PHOTO;VALUE=uri:https://example.test/first'
  ]);
  const primary = card('Primary', [
    'UID:primary', 'BDAY:1991-01-01', 'item1.TEL;TYPE=CELL:+12025550123',
    'item1.X-ABLabel:Work', 'item2.ADR;TYPE=HOME:;;Street;City;;;',
    'item2.X-ABLabel:Home', 'EMAIL:keep@example.test', 'NOTE:second note',
    'PHOTO;VALUE=uri:https://example.test/primary'
  ]);
  const state = prepareCombine([input(first, 'first.vcf'), input(primary, 'primary.vcf')]);
  const output = finishCombine(state, [{ id: 0, action: 'merge', primary: 1 }]).vcf;
  const parsed = parseCards(output);
  assert.equal(parsed.length, 1);
  assert.match(output, /FN:Primary/);
  assert.match(output, /UID:primary/);
  assert.doesNotMatch(output, /UID:first|BDAY:1990|example.test\/first/);
  assert.match(output, /BDAY:1991-01-01/);
  assert.match(output, /PHOTO;VALUE=uri:https:\/\/example.test\/primary/);
  assert.match(output, /item1.X-ABLabel:Work/);
  assert.match(output, /merged-1-1.TEL;TYPE=CELL:\+12025550123/);
  assert.match(output, /merged-1-1.X-ABLabel:Personal/);
  assert.match(output, /item2.ADR;TYPE=HOME:;;Street;City;;;/);
  assert.match(output, /NOTE:first note/);
  assert.match(output, /NOTE:second note/);
  assert.match(output, /X-UNKNOWN:untouched/);
  assert.equal(state.preview.rows[0].members[1].source, 'primary.vcf');
});

test('keeps mixed-version duplicates separate and rejects forged or incomplete merge decisions', () => {
  const state = prepareCombine([input(card('v3', ['EMAIL:person@example.test']) +
    card('v4', ['EMAIL:person@example.test'], '4.0'))]);
  assert.equal(state.preview.rows[0].mergeable, false);
  assert.equal(parseCards(finishCombine(state, keep(state)).vcf).length, 2);
  assert.throws(() => finishCombine(state, [{ id: 0, action: 'merge', primary: 0 }]), /Different vCard versions/);
  assert.throws(() => finishCombine(state, []), /Review/);
  assert.throws(() => finishCombine(state, [{ id: 99, action: 'keep' }]), /Invalid duplicate/);
  const compatible = prepareCombine([input(card('A', ['EMAIL:a@example.test']) + card('B', ['EMAIL:a@example.test']))]);
  assert.throws(() => finishCombine(compatible, [{ id: 0, action: 'merge', primary: 99 }]), /primary contact/);
  assert.throws(() => finishCombine(compatible, [{ id: 0, action: 'delete' }]), /Invalid duplicate/);
});

test('reviews 1000 contacts in independent groups and removes only approved duplicate records', () => {
  const text = Array.from({ length: 1000 }, (_unused, i) =>
    card(`Person ${i}`, [`EMAIL:person${Math.floor(i / 2)}@example.test`])).join('');
  const state = prepareCombine([input(text)]);
  assert.equal(state.groups.length, 500);
  const result = finishCombine(state, state.groups.map(group => ({
    id: group.id, action: group.id % 2 ? 'keep' : 'merge', primary: group.indices[1]
  })));
  assert.equal(result.exported, 750);
  assert.equal(result.mergedGroups, 250);
  assert.equal(result.removed, 250);
  assert.equal(parseCards(result.vcf).length, 750);
  assert.doesNotMatch(result.vcf, /FN:Person 0\r/);
  assert.match(result.vcf, /FN:Person 1\r/);
  assert.match(result.vcf, /FN:Person 2\r/);
  assert.match(result.vcf, /FN:Person 3\r/);
});

test('preserves linked field metadata instead of merging unrelated field identity namespaces', () => {
  const text = card('First', ['EMAIL;PID=1.1:person@example.test', 'CLIENTPIDMAP:1;urn:uuid:first'], '4.0') +
    card('Second', ['EMAIL;PID=1.1:person@example.test', 'CLIENTPIDMAP:1;urn:uuid:second'], '4.0');
  const state = prepareCombine([input(text)]);
  assert.equal(state.preview.rows[0].mergeable, false);
  assert.match(state.preview.rows[0].reason, /field metadata/);
  assert.equal(finishCombine(state, keep(state)).vcf, text);
  assert.throws(() => finishCombine(state, [{ id: 0, action: 'merge', primary: 0 }]), /field metadata/);
});

test('combines nameless records without dropping contacts and exposes name-repair counts', () => {
  const original = [
    'BEGIN:VCARD\r\nVERSION:3.0\r\nN:Doe;Jane;;;\r\nTEL:+12025550123\r\nUID:first\r\nEND:VCARD\r\n',
    'BEGIN:VCARD\r\nVERSION:3.0\r\nTEL:+12025550123\r\nNOTE:Second record\r\nEND:VCARD\r\n',
    'BEGIN:VCARD\r\nVERSION:3.0\r\nNOTE:No identifiers\r\nEND:VCARD\r\n'
  ].join('');
  const state = prepareCombine([input(original)]);
  assert.equal(state.preview.repairedNames, 3);
  assert.equal(state.preview.unnamedContacts, 1);
  assert.deepEqual(state.preview.rows[0].members.map(member => member.name), ['Jane Doe', '+12025550123']);
  const output = finishCombine(state, keep(state));
  assert.equal(output.exported, 3);
  assert.equal(parseCards(output.vcf).length, 3);
  assert.match(output.vcf, /N:Doe;Jane;;;\r\nTEL:\+12025550123\r\nUID:first/);
  assert.match(output.vcf, /NOTE:No identifiers\r\nFN:Unnamed contact 3/);
});
