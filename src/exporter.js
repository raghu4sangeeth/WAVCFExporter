'use strict';

const { card } = require('./vcard');

function numberFromId(id) {
  const match = /^([1-9]\d{6,14})@(?:c\.us|s\.whatsapp\.net)$/.exec(id || '');
  return match ? `+${match[1]}` : null;
}

async function exportContacts(client, getPhoto, onProgress = () => {}) {
  const contacts = (await client.getContacts())
    .filter(contact => contact.isMyContact && contact.isWAContact && !contact.isGroup && !contact.isMe);
  const cards = [];
  const seen = new Set();
  const result = { total: contacts.length, exported: 0, withPhoto: 0, withoutPhoto: 0, photoErrors: 0, skipped: 0 };

  for (const contact of contacts) {
    let number = numberFromId(contact.id?._serialized);
    if (!number && contact.id?._serialized) {
      try {
        const resolved = await client.getContactLidAndPhone([contact.id._serialized]);
        number = numberFromId(resolved[0]?.pn);
      } catch (error) {
        console.error('Could not resolve a contact phone number:', error.message);
      }
    }
    if (!number || seen.has(number)) {
      result.skipped++;
    } else {
      seen.add(number);
      let photo = null;
      try {
        const url = await contact.getProfilePicUrl();
        if (url) photo = await getPhoto(url);
      } catch (error) {
        result.photoErrors++;
        console.error('Could not retrieve a contact photo:', error.message);
      }
      if (photo) result.withPhoto++;
      else result.withoutPhoto++;
      cards.push(card({ name: contact.name || contact.pushname || number, number, photo }));
      result.exported++;
    }
    onProgress({ ...result, processed: result.exported + result.skipped });
  }
  return { ...result, vcf: cards.join('') };
}

module.exports = { exportContacts, numberFromId };
