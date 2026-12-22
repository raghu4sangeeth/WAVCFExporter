'use strict';

const { parseCards, normalizeCountry, phoneKeys, displayName, embeddedPhoto, values, serialize, nameRepairSummary } = require('./merge');
const { foldLine } = require('./vcard');

const singleValues = new Set([
  'UID', 'BDAY', 'ANNIVERSARY', 'GENDER', 'KIND', 'PRODID', 'REV',
  'NAME', 'PROFILE', 'CLASS', 'SORT-STRING', 'PHOTO'
]);

function groupName(item) {
  const field = item.header.split(';')[0];
  return field.includes('.') ? field.slice(0, field.lastIndexOf('.')).toUpperCase() : '';
}

function emails(card) {
  return values(card, 'EMAIL').map(item => item.value.trim()).filter(Boolean);
}

function prepareCombine(inputs, country = '') {
  country = normalizeCountry(country);
  if (!Array.isArray(inputs) || inputs.length < 1 || inputs.length > 5) throw new Error('Select between one and five VCF files.');
  const contacts = inputs.flatMap(input => parseCards(input.text).map(card => ({
    card, source: input.name, phones: phoneKeys(card, country || undefined), emails: emails(card)
  })));
  const parents = contacts.map((_contact, i) => i);
  function root(i) {
    while (parents[i] !== i) {
      parents[i] = parents[parents[i]];
      i = parents[i];
    }
    return i;
  }
  const seen = new Map();
  contacts.forEach((contact, i) => {
    const keys = [
      ...contact.phones.map(value => `phone:${value}`),
      ...contact.emails.map(value => `email:${value.toLowerCase()}`),
      ...values(contact.card, 'UID').filter(item => item.value.trim()).map(item => `uid:${item.value.trim()}`)
    ];
    for (const key of keys) {
      if (seen.has(key)) parents[root(i)] = root(seen.get(key));
      else seen.set(key, i);
    }
  });
  const clusters = new Map();
  contacts.forEach((_contact, i) => {
    const key = root(i);
    if (!clusters.has(key)) clusters.set(key, []);
    clusters.get(key).push(i);
  });
  const groups = [...clusters.values()].filter(indices => indices.length > 1).map((indices, id) => {
    const mixed = new Set(indices.map(i => contacts[i].card.version)).size > 1;
    const linked = indices.some(i => contacts[i].card.properties.some(item =>
      item.name === 'CLIENTPIDMAP' || /;(?:PID|ALTID)=/i.test(item.header)));
    const reason = mixed
      ? 'Different vCard versions must be kept separate. Re-export these contacts in the same version to merge their fields.'
      : linked ? 'Linked PID/ALTID field metadata: keep these records separate to preserve their field identities.' : '';
    return { id, indices, mergeable: !reason, reason };
  });
  return {
    contacts, groups,
    preview: {
      total: contacts.length,
      ...nameRepairSummary(contacts.map(contact => contact.card)),
      unique: contacts.length - groups.reduce((count, group) => count + group.indices.length, 0),
      rows: groups.map(group => ({
        id: group.id, kind: 'duplicate', mergeable: group.mergeable, reason: group.reason,
        members: group.indices.map(id => {
          const contact = contacts[id];
          return {
            id, name: displayName(contact.card), numbers: contact.phones.join(', '),
            emails: contact.emails.join(', '), source: contact.source, version: contact.card.version,
            photo: embeddedPhoto(contact.card)?.preview || null,
            hasPhoto: values(contact.card, 'PHOTO').some(item => item.value.trim()),
            fields: contact.card.properties.filter(item => !['BEGIN', 'END', 'VERSION', 'PHOTO'].includes(item.name))
              .map(item => `${item.header}: ${item.value.length > 200 ? `${item.value.slice(0, 200)}... (preview truncated)` : item.value}`)
          };
        })
      }))
    }
  };
}

function mergeCards(cards) {
  const properties = [];
  const singletonNames = new Set();
  const distinct = new Set();
  const usedGroups = new Set(cards[0].properties.map(groupName).filter(Boolean).map(name => name.toUpperCase()));
  const isSingle = name => singleValues.has(name) || (cards[0].version === '3.0' && ['GEO', 'TZ'].includes(name));
  cards.forEach((card, index) => {
    const renamed = new Map();
    const acceptedGroups = new Set();
    const pending = [];
    for (const item of card.properties) {
      if (['BEGIN', 'END', 'VERSION'].includes(item.name)) continue;
      if (index && ['FN', 'N'].includes(item.name)) continue;
      const group = groupName(item);
      if (index && group && item.name.startsWith('X-')) {
        pending.push(item);
        continue;
      }
      if (isSingle(item.name)) {
        if (singletonNames.has(item.name) || !item.value.trim()) continue;
        singletonNames.add(item.name);
      }
      const ungrouped = group ? item.header.slice(group.length + 1) : item.header;
      const labels = group ? card.properties.filter(other => groupName(other) === group && other.name.startsWith('X-'))
        .map(other => `${other.name}:${other.value}`).sort().join('|') : '';
      const key = `${ungrouped.toUpperCase()}:${item.value}|${labels}`;
      if (index && distinct.has(key)) continue;
      distinct.add(key);
      properties.push(rename(item, group));
      if (group) acceptedGroups.add(group);
    }
    for (const item of pending) {
      const group = groupName(item);
      // Copy labels only with their associated fields; unrelated custom fields remain intact.
      if (item.name === 'X-ABLABEL' && !acceptedGroups.has(group)) continue;
      properties.push(rename(item, group));
    }
    function rename(item, group) {
      if (!index || !group) return item;
      if (!renamed.has(group)) {
        let suffix = 1;
        let name;
        do { name = `merged-${index}-${suffix++}`; } while (usedGroups.has(name.toUpperCase()));
        usedGroups.add(name.toUpperCase());
        renamed.set(group, name);
      }
      const prefix = renamed.get(group);
      const header = prefix + item.header.slice(group.length);
      return { ...item, header, raw: foldLine(`${header}:${item.value}`) };
    }
  });
  const version = cards[0].properties.find(item => item.name === 'VERSION');
  if (!properties.some(item => item.name === 'FN')) properties.unshift(values(cards[0], 'FN')[0]);
  const begin = cards[0].properties[0];
  const end = cards[0].properties.at(-1);
  return serialize({ version: cards[0].version, properties: [begin, version, ...properties, end] });
}

function finishCombine(state, decisions) {
  if (!Array.isArray(decisions) || decisions.length !== state.groups.length) throw new Error('Review the duplicate groups before saving.');
  const replacements = new Map();
  const removed = new Set();
  let mergedGroups = 0;
  state.groups.forEach((group, i) => {
    const choice = decisions[i];
    if (!choice || choice.id !== group.id || !['keep', 'merge'].includes(choice.action)) throw new Error('Invalid duplicate review. Load the files again.');
    if (choice.action === 'keep') return;
    if (!group.mergeable) throw new Error(group.reason);
    if (!group.indices.includes(choice.primary)) throw new Error('Select a primary contact from this duplicate group.');
    const ordered = [choice.primary, ...group.indices.filter(id => id !== choice.primary)];
    replacements.set(group.indices[0], mergeCards(ordered.map(id => state.contacts[id].card)));
    group.indices.slice(1).forEach(id => removed.add(id));
    mergedGroups++;
  });
  return {
    vcf: state.contacts.map((contact, i) => removed.has(i) ? '' : replacements.get(i) || serialize(contact.card)).join(''),
    total: state.contacts.length, exported: state.contacts.length - removed.size,
    mergedGroups, removed: removed.size
  };
}

module.exports = { prepareCombine, finishCombine };
