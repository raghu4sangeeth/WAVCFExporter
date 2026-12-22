'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { prepareMerge, finishMerge, parseCards, displayName, serialize, nameRepairSummary } = require('../src/merge');

const jpeg = Buffer.from('ffd8ff012345', 'hex').toString('base64');
const png = Buffer.from('89504e470d0a1a0a0123', 'hex').toString('base64');
const photo = `PHOTO;ENCODING=b;TYPE=JPEG:${jpeg}`;
const contact = (name, phones = [], extra = [], version = '3.0') => [
  'BEGIN:VCARD', `VERSION:${version}`, `FN:${name}`, `N:${name};;;;`,
  ...phones.map(number => `TEL;TYPE=CELL:${number}`), ...extra, 'END:VCARD', ''
].join('\r\n');

test('matches local numbers using the supplied country and preserves iCloud fields', () => {
  const base = contact('iCloud Name', ['(202) 555-0123'], [
    'UID:original-uid', 'EMAIL:person@example.test', 'NOTE:Keep\\nthis',
    `item1.PHOTO;ENCODING=b;TYPE=PNG:${png}`,
    'X-CUSTOM:untouched\r\n continuation'
  ]) + contact('Unrelated', ['+442079460123']);
  const state = prepareMerge(base, contact('WhatsApp Name', ['+1 202 555 0123'], [photo]), 'us');
  assert.equal(state.rows[0].kind, 'matched');
  assert.equal(state.preview.rows[0].targetName, 'iCloud Name');
  assert.match(state.preview.rows[0].existingPhoto, /^data:image\/png/);
  const kept = finishMerge(state, [{ id: 0, action: 'keep' }]);
  assert.equal(kept.vcf, base);
  const changed = finishMerge(state, [{ id: 0, action: 'whatsapp' }]);
  assert.equal(changed.updated, 1);
  assert.ok(changed.vcf.includes('UID:original-uid\r\nEMAIL:person@example.test\r\nNOTE:Keep\\nthis\r\n'));
  assert.ok(changed.vcf.includes('X-CUSTOM:untouched\r\n continuation'));
  assert.ok(changed.vcf.includes('FN:iCloud Name'));
  assert.ok(!changed.vcf.includes('FN:WhatsApp Name'));
  assert.equal((changed.vcf.match(/PHOTO/g) || []).length, 1);
  assert.ok(changed.vcf.includes(photo));
  assert.ok(changed.vcf.endsWith(contact('Unrelated', ['+442079460123'])));
});

test('requires a photo decision when both have photos and only adds explicitly approved unmatched contacts', () => {
  const state = prepareMerge(contact('Existing', ['+12025550123'], [`PHOTO;ENCODING=b;TYPE=PNG:${png}`]),
    contact('Match', ['+12025550123'], [photo]) +
    contact('Add me', ['+442079460123'], [photo, 'UID:original-uid']) +
    contact('Skip me', ['+919876543210']));
  assert.throws(() => finishMerge(state, []), /Review all/);
  assert.throws(() => finishMerge(state, [{ id: 0, action: '' }, { id: 1, action: 'add' }, { id: 2, action: 'skip' }]), /Choose which photo/);
  const result = finishMerge(state, [{ id: 0, action: 'keep' }, { id: 1, action: 'add' }, { id: 2, action: 'skip' }]);
  assert.equal(result.added, 1);
  assert.equal(result.skipped, 1);
  assert.equal(result.updated, 0);
  assert.equal(parseCards(result.vcf).length, 2);
  assert.match(result.vcf, /FN:Add me/);
  assert.doesNotMatch(result.vcf, /FN:Skip me|UID:original-uid/);
  assert.match(result.vcf, /UID:urn:uuid:/);
});

test('skips ambiguous targets, duplicate source numbers, and unmatchable contacts', () => {
  const base = contact('A', ['+12025550123']) + contact('B', ['+12025550123']);
  const state = prepareMerge(base, contact('Both', ['+12025550123']) +
    contact('Duplicate1', ['+442079460123']) + contact('Duplicate2', ['+442079460123']) +
    contact('No number') + contact('Local only', ['2025550124']));
  assert.deepEqual(state.rows.map(row => row.kind), ['ambiguous', 'ambiguous', 'ambiguous', 'unmatchable', 'unmatchable']);
  const result = finishMerge(state, state.rows.map(row => ({ id: row.id, action: 'skip' })));
  assert.equal(result.vcf, base);
  assert.equal(result.skipped, 5);
  assert.throws(() => finishMerge(state, state.rows.map(row => ({ id: row.id, action: 'add' }))), /must be skipped/);
});

test('automatically chooses one WhatsApp photo for multiple numbers on one unique iCloud contact', () => {
  const state = prepareMerge(contact('Two phones', ['+12025550123', '+442079460123']),
    contact('One', ['+12025550123'], [photo]) + contact('Two', ['+442079460123'], [`PHOTO;ENCODING=b;TYPE=PNG:${png}`]));
  assert.deepEqual(state.rows.map(row => row.kind), ['matched', 'combined']);
  assert.ok(state.preview.rows.every(row => !row.needsInput));
  const result = finishMerge(state, [{ id: 0, action: 'auto' }, { id: 1, action: 'skip' }]);
  assert.equal(result.updated, 1);
  assert.equal(result.combined, 1);
  assert.equal(parseCards(result.vcf).length, 1);
  assert.ok(result.vcf.includes(photo));
  assert.ok(result.vcf.includes('TEL;TYPE=CELL:+12025550123\r\nTEL;TYPE=CELL:+442079460123'));
  assert.equal((result.vcf.match(/PHOTO/g) || []).length, 1);
});

test('keeps only the first existing iCloud photo automatically for multi-number or multi-photo contacts', () => {
  const first = `PHOTO;ENCODING=b;TYPE=PNG:${png}`;
  for (const phones of [['+12025550123'], ['+12025550123', '+442079460123']]) {
    const state = prepareMerge(contact('iCloud', phones, [first, photo, 'EMAIL:keep@example.test']),
      contact('WhatsApp', ['+12025550123'], [photo]));
    assert.equal(state.preview.rows[0].needsInput, false);
    assert.equal(state.preview.rows[0].defaultAction, 'keep');
    const result = finishMerge(state, [{ id: 0, action: 'keep' }]);
    assert.ok(result.vcf.includes(first));
    assert.ok(result.vcf.includes('EMAIL:keep@example.test'));
    assert.equal((result.vcf.match(/PHOTO/g) || []).length, 1);
  }
});

test('chooses the first usable WhatsApp photo even if earlier entries or properties have no usable photo', () => {
  const state = prepareMerge(contact('iCloud', ['+12025550123', '+442079460123']),
    contact('No photo', ['+12025550123']) +
    contact('Several photos', ['+442079460123'], ['PHOTO;VALUE=uri:https://example.test/remote', `PHOTO;ENCODING=b;TYPE=PNG:${png}`, photo]));
  assert.deepEqual(state.rows.map(row => row.kind), ['combined', 'matched']);
  assert.equal(state.preview.rows[1].needsInput, false);
  const result = finishMerge(state, [{ id: 0, action: 'skip' }, { id: 1, action: 'auto' }]);
  assert.ok(result.vcf.includes(`PHOTO;ENCODING=b;TYPE=PNG:${png}`));
  assert.equal((result.vcf.match(/PHOTO/g) || []).length, 1);
});

test('only flags ordinary photo conflicts and proposed additions as needing input', () => {
  const base = contact('Auto fill', ['+12025550123']) +
    contact('Conflict', ['+442079460123'], [photo]) +
    contact('No change', ['+919876543210']) +
    contact('Multi', ['+12025550124', '+12025550125'], [photo]);
  const state = prepareMerge(base,
    contact('Auto fill', ['+12025550123'], [photo]) +
    contact('Conflict', ['+442079460123'], [photo]) +
    contact('No change', ['+919876543210']) +
    contact('Multi', ['+12025550124'], [photo]) +
    contact('New', ['+12025550126']) +
    contact('Unusable'));
  assert.deepEqual(state.preview.rows.filter(row => row.needsInput).map(row => row.name), ['Conflict', 'New']);
  assert.deepEqual(state.preview.rows.map(row => row.defaultAction), ['auto', null, 'keep', 'keep', null, 'skip']);
});

test('converts an embedded photo for a vCard 4.0 target with a tel URI', () => {
  const state = prepareMerge(contact('v4', ['tel:+12025550123'], [], '4.0'),
    contact('WhatsApp', ['+12025550123'], [photo]));
  assert.equal(state.rows[0].kind, 'matched');
  const result = finishMerge(state, [{ id: 0, action: 'auto' }]);
  assert.match(result.vcf, /VERSION:4\.0/);
  assert.ok(result.vcf.includes(`PHOTO:data:image/jpeg;base64,${jpeg}`));
  const reverse = prepareMerge(contact('v3', ['+12025550123']), result.vcf);
  assert.ok(reverse.preview.rows[0].whatsappPhoto);
});

test('automatically fills missing and empty iCloud photos while preserving other fields', () => {
  for (const existingPhoto of [[], ['PHOTO:'], ['item1.PHOTO:   ']]) {
    const base = contact('iCloud Name', ['+12025550123'], [...existingPhoto, 'EMAIL:keep@example.test']);
    const state = prepareMerge(base, contact('WhatsApp Name', ['+12025550123'], [photo]));
    assert.equal(state.preview.rows[0].hasExistingPhoto, false);
    const result = finishMerge(state, [{ id: 0, action: 'auto' }]);
    assert.equal(result.updated, 1);
    assert.ok(result.vcf.includes(photo));
    assert.ok(result.vcf.includes('FN:iCloud Name\r\n'));
    assert.ok(result.vcf.includes('EMAIL:keep@example.test\r\n'));
    assert.equal((result.vcf.match(/PHOTO/g) || []).length, 1);
  }
});

test('does not automatically replace an existing photo whose preview is unavailable', () => {
  const base = contact('External photo', ['+12025550123'], ['PHOTO;VALUE=uri:https://example.test/photo']);
  const state = prepareMerge(base, contact('WhatsApp', ['+12025550123'], [photo]));
  assert.equal(state.preview.rows[0].hasExistingPhoto, true);
  assert.equal(state.preview.rows[0].existingPhoto, null);
  assert.throws(() => finishMerge(state, [{ id: 0, action: 'auto' }]), /Choose which photo/);
  assert.equal(finishMerge(state, [{ id: 0, action: 'keep' }]).vcf, base);
  assert.equal(finishMerge(state, [{ id: 0, action: 'whatsapp' }]).updated, 1);
});

test('leaves a matched contact unchanged when neither has a photo', () => {
  const base = contact('iCloud', ['+12025550123']);
  const state = prepareMerge(base, contact('WhatsApp', ['+12025550123']));
  const result = finishMerge(state, [{ id: 0, action: 'keep' }]);
  assert.equal(result.vcf, base);
  assert.equal(result.updated, 0);
});

test('preserves unsupported existing photo links without fetching them', () => {
  const base = contact('External photo', ['+12025550123'], ['PHOTO;VALUE=uri:https://example.test/photo']);
  const state = prepareMerge(base, contact('WhatsApp', ['+12025550123']));
  assert.equal(state.preview.rows[0].hasExistingPhoto, true);
  assert.equal(state.preview.rows[0].existingPhoto, null);
  assert.equal(finishMerge(state, [{ id: 0, action: 'keep' }]).vcf, base);
});

test('matches encoded telephone URIs and keeps distinct extensions separate', () => {
  const state = prepareMerge(contact('Extension', ['tel:%2B12025550123;ext=12']),
    contact('Match', ['+12025550123 ext. 12'], [photo]) +
    contact('Other extension', ['+12025550123 ext. 13']));
  assert.deepEqual(state.rows.map(row => row.kind), ['matched', 'new']);
});

test('restores absent formatted names from escaped structured names in vCard 3.0 and 4.0', () => {
  for (const version of ['3.0', '4.0']) {
    const family = `D\\,oe\\; ${'\u00e9'.repeat(60)}`;
    const structured = `N:${family};Jane,Janet;A.;Dr.;III`;
    const text = `BEGIN:VCARD\r\nVERSION:${version}\r\n${structured}\r\nUID:keep-uid\r\nNOTE:Keep\\nthis\r\nEND:VCARD\r\n`;
    const [parsed] = parseCards(text);
    const expected = `Dr. Jane Janet A. D,oe; ${'\u00e9'.repeat(60)} III`;
    assert.equal(displayName(parsed), expected);
    const fn = parsed.properties.find(item => item.name === 'FN');
    assert.ok(fn.value.includes('D\\,oe\\;'));
    assert.ok(fn.raw.split('\r\n').every(line => Buffer.byteLength(line) <= 75));
    const output = serialize(parsed);
    assert.ok(output.includes(structured));
    assert.match(output, /UID:keep-uid\r\nNOTE:Keep\\nthis\r\n/);
    const reparsed = parseCards(output);
    assert.equal(displayName(reparsed[0]), expected);
    assert.equal(nameRepairSummary(reparsed).repairedNames, 0);
  }
});

test('repairs blank names without dropping organization, email, phone or unnamed-only records', () => {
  const fields = [
    ['N:;;;;', 'ORG:Example\\; Co;Support', 'EMAIL:ignored@example.test'],
    ['EMAIL:mailto:person@example.test', 'TEL:+12025550123'],
    ['TEL;VALUE=uri:tel:+12025550124'],
    ['UID:unnamed-uid', 'NOTE:Keep this contact']
  ];
  const text = fields.map(items => [
    'BEGIN:VCARD', 'VERSION:3.0', 'FN: \t', 'FN:', ...items, 'END:VCARD', ''
  ].join('\r\n')).join('') + 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:\r\nFN:Existing name\r\nN:Other;;;;\r\nEND:VCARD\r\n';
  const parsed = parseCards(text);
  assert.deepEqual(parsed.map(displayName), ['Example; Co - Support', 'person@example.test', '+12025550124', 'Unnamed contact 4', 'Existing name']);
  assert.deepEqual(nameRepairSummary(parsed), { repairedNames: 4, unnamedContacts: 1 });
  assert.ok(parsed.slice(0, 4).every(card => card.properties.filter(item => item.name === 'FN').length === 1));
  const output = parsed.map(card => serialize(card)).join('');
  assert.match(output, /UID:unnamed-uid\r\nNOTE:Keep this contact/);
  assert.ok(output.endsWith('FN:\r\nFN:Existing name\r\nN:Other;;;;\r\nEND:VCARD\r\n'));
  assert.equal(parseCards(output).length, 5);
  assert.throws(() => parseCards('BEGIN:VCARD\r\nVERSION:3.0\r\nN;ENCODING=QUOTED-PRINTABLE:Doe;Jane;;;\r\nEND:VCARD\r\n'), /Quoted-printable/);
});

test('photo merging accepts nameless inputs and reports repairs without changing other base fields', () => {
  const base = contact('Existing', ['+12025550123'], ['UID:base-uid', 'EMAIL:keep@example.test']).replace('FN:Existing\r\n', '');
  const source = contact('WhatsApp', ['+12025550123'], [photo]).replace('FN:WhatsApp\r\n', '');
  const state = prepareMerge(base, source);
  assert.equal(state.preview.repairedNames, 2);
  assert.equal(state.preview.unnamedContacts, 0);
  assert.equal(state.preview.rows[0].targetName, 'Existing');
  const result = finishMerge(state, [{ id: 0, action: 'auto' }]);
  assert.equal(result.updated, 1);
  assert.match(result.vcf, /FN:Existing/);
  assert.match(result.vcf, /UID:base-uid\r\nEMAIL:keep@example.test/);
  assert.ok(result.vcf.includes(photo));
});

test('rejects malformed, unsupported and incomplete vCards rather than producing partial output', () => {
  assert.throws(() => prepareMerge('garbage', contact('WhatsApp')), /outside a vCard/);
  assert.throws(() => parseCards(contact('Legacy', [], [], '2.1')), /Only vCard/);
  assert.throws(() => parseCards('BEGIN:VCARD\nVERSION:3.0\nFN:Test'), /incomplete/);
  assert.throws(() => parseCards(contact('Bad', [], ['NOT_A_PROPERTY'])), /missing value separator/);
  assert.throws(() => prepareMerge(contact('Base'), contact('WhatsApp'), 'not-a-country'), /country code/);
});
