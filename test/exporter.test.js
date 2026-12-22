'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { exportContacts, numberFromId } = require('../src/exporter');

function contact(id, options = {}) {
  return {
    id: { _serialized: id }, isMyContact: true, isWAContact: true,
    name: id, getProfilePicUrl: async () => options.url,
    ...options
  };
}

test('exports saved contacts, resolves LIDs, and counts skipped and failed photos', async () => {
  const contacts = [
    contact('12025550123@c.us', { name: 'Alice', url: 'photo' }),
    contact('123456789@lid', { name: 'Bob', url: 'broken' }),
    contact('987654321@lid'),
    contact('12025550123@c.us'),
    contact('12025550124@c.us', { isMyContact: false }),
    contact('12025550125@c.us', { isGroup: true })
  ];
  const client = {
    getContacts: async () => contacts,
    getContactLidAndPhone: async ([id]) => [{ pn: id === '123456789@lid' ? '12025550126@c.us' : undefined }]
  };
  const progress = [];
  const result = await exportContacts(client, async url => {
    if (url === 'broken') throw new Error('test failure');
    return { type: 'JPEG', data: Buffer.from('image') };
  }, value => progress.push(value));
  assert.deepEqual(
    { total: result.total, exported: result.exported, withPhoto: result.withPhoto, withoutPhoto: result.withoutPhoto, photoErrors: result.photoErrors, skipped: result.skipped },
    { total: 4, exported: 2, withPhoto: 1, withoutPhoto: 1, photoErrors: 1, skipped: 2 }
  );
  assert.equal((result.vcf.match(/BEGIN:VCARD/g) || []).length, 2);
  assert.match(result.vcf, /TEL;TYPE=CELL:\+12025550126/);
  assert.equal(progress.at(-1).processed, 4);
});

test('never treats a LID as a telephone number', () => {
  assert.equal(numberFromId('12025550123@lid'), null);
  assert.equal(numberFromId('12025550123@c.us'), '+12025550123');
  assert.equal(numberFromId('12025550123@s.whatsapp.net'), '+12025550123');
});

test('handles contacts with no available profile photo', async () => {
  const result = await exportContacts({ getContacts: async () => [contact('12025550123@c.us')] }, () => {
    throw new Error('Must not fetch without a URL');
  });
  assert.equal(result.withoutPhoto, 1);
  assert.equal(result.photoErrors, 0);
  assert.doesNotMatch(result.vcf, /PHOTO;/);
});
