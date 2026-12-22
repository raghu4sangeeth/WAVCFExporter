'use strict';

const { parsePhoneNumberFromString, isSupportedCountry } = require('libphonenumber-js');
const { randomUUID } = require('node:crypto');
const { foldLine, escapeText } = require('./vcard');

function property(line) {
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted;
    if (line[i] === ':' && !quoted) {
      const header = line.slice(0, i);
      return { name: header.split(';')[0].split('.').at(-1).toUpperCase(), header, value: line.slice(i + 1) };
    }
  }
  throw new Error('Malformed vCard property: missing value separator.');
}

function parseCards(text) {
  const cards = [];
  let lines;
  for (const raw of text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').split('\n')) {
    if (/^[ \t]/.test(raw)) {
      if (!lines?.length) throw new Error('Invalid vCard line continuation.');
      lines[lines.length - 1] += `\r\n${raw}`;
    } else if (raw.toUpperCase() === 'BEGIN:VCARD') {
      if (lines) throw new Error('Nested vCards are not supported.');
      lines = [raw];
    } else if (raw.toUpperCase() === 'END:VCARD') {
      if (!lines) throw new Error('Unexpected end of vCard.');
      lines.push(raw);
      const properties = lines.map(rawLine => ({ ...property(rawLine.replace(/\r\n[ \t]/g, '')), raw: rawLine }));
      const version = properties.filter(item => item.name === 'VERSION');
      if (version.length !== 1 || !['3.0', '4.0'].includes(version[0].value)) {
        throw new Error('Only vCard 3.0 and 4.0 are supported. Export a fresh vCard 3.0 or 4.0 from your contacts app.');
      }
      if (properties.some(item => /;ENCODING=QUOTED-PRINTABLE(?:;|$)/i.test(item.header))) {
        throw new Error('Quoted-printable vCards are not supported. Export a fresh vCard 3.0 or 4.0 from your contacts app.');
      }
      const card = { properties, version: version[0].value };
      if (!values(card, 'FN').some(item => unescapeText(item.value).trim())) {
        const name = fallbackName(card, cards.length + 1);
        const value = escapeText(name.text);
        for (let i = properties.length - 1; i >= 0; i--) {
          if (properties[i].name === 'FN') properties.splice(i, 1);
        }
        properties.splice(properties.length - 1, 0, { name: 'FN', header: 'FN', value, raw: foldLine(`FN:${value}`) });
        card.repairedNameSource = name.source;
      }
      cards.push(card);
      lines = undefined;
    } else if (lines) {
      if (raw) lines.push(raw);
    } else if (raw.trim()) {
      throw new Error('Unexpected content outside a vCard.');
    }
  }
  if (lines) throw new Error('An input vCard is incomplete.');
  if (!cards.length) throw new Error('The selected file contains no contacts.');
  return cards;
}

function values(card, name) {
  return card.properties.filter(item => item.name === name);
}

function unescapeText(value) {
  return value.replace(/\\([nN,;\\])/g, (_match, escaped) => /n/i.test(escaped) ? '\n' : escaped);
}

function splitText(value, separator) {
  const parts = [''];
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '\\' && i + 1 < value.length) parts[parts.length - 1] += value[i] + value[++i];
    else if (value[i] === separator) parts.push('');
    else parts[parts.length - 1] += value[i];
  }
  return parts;
}

function fallbackName(card, position) {
  for (const item of values(card, 'N')) {
    const components = splitText(item.value, ';').map(component =>
      splitText(component, ',').map(value => unescapeText(value).trim()).filter(Boolean).join(' '));
    const text = [components[3], components[1], components[2], components[0], components[4]].filter(Boolean).join(' ');
    if (text) return { text, source: 'N' };
  }
  for (const item of values(card, 'ORG')) {
    const text = splitText(item.value, ';').map(value => unescapeText(value).trim()).filter(Boolean).join(' - ');
    if (text) return { text, source: 'ORG' };
  }
  for (const source of ['EMAIL', 'TEL']) {
    for (const item of values(card, source)) {
      const text = unescapeText(item.value).trim().replace(source === 'TEL' ? /^tel:/i : /^mailto:/i, '');
      if (text) return { text, source };
    }
  }
  return { text: `Unnamed contact ${position}`, source: 'placeholder' };
}

function nameRepairSummary(cards) {
  return {
    repairedNames: cards.filter(card => card.repairedNameSource).length,
    unnamedContacts: cards.filter(card => card.repairedNameSource === 'placeholder').length
  };
}

function displayName(card) {
  return unescapeText(values(card, 'FN').find(item => unescapeText(item.value).trim()).value);
}

function phoneKeys(card, country) {
  const keys = new Set();
  for (const item of values(card, 'TEL')) {
    const number = /^tel:/i.test(item.value) ? decodeURIComponent(item.value.slice(4)) : item.value;
    const parsed = parsePhoneNumberFromString(number, { defaultCountry: country, extract: false });
    if (parsed?.isPossible()) keys.add(`${parsed.number}${parsed.ext ? `;ext=${parsed.ext}` : ''}`);
  }
  return [...keys];
}

function readEmbeddedPhoto(photo) {
  let base64;
  const uri = /^data:image\/(?:jpeg|png);base64,([A-Za-z0-9+/=\s]+)$/i.exec(photo.value);
  if (uri) base64 = uri[1];
  else if (/;ENCODING=(?:b|base64)(?:;|$)/i.test(photo.header)) base64 = photo.value;
  else return null;
  base64 = base64.replace(/\s/g, '');
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64) || base64.length > 7 * 1024 * 1024) return null;
  const data = Buffer.from(base64, 'base64');
  let type;
  if (data.length >= 3 && data.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) type = 'JPEG';
  else if (data.length >= 8 && data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) type = 'PNG';
  else return null;
  return { type, base64, preview: `data:image/${type.toLowerCase()};base64,${base64}` };
}

function embeddedPhoto(card) {
  for (const photo of values(card, 'PHOTO')) {
    const parsed = readEmbeddedPhoto(photo);
    if (parsed) return parsed;
  }
  return null;
}

function normalizeCountry(country = '') {
  if (typeof country !== 'string') throw new Error('Invalid country code.');
  country = country.trim().toUpperCase();
  if (country && !isSupportedCountry(country)) throw new Error('Enter a supported two-letter country code, such as US or IN, or leave it blank for international numbers only.');
  return country;
}

function prepareMerge(icloudText, whatsappText, country = '') {
  country = normalizeCountry(country);
  const icloud = parseCards(icloudText);
  const whatsapp = parseCards(whatsappText);
  const index = new Map();
  const targetKeys = icloud.map(card => phoneKeys(card, country || undefined));
  targetKeys.forEach((keys, i) => keys.forEach(key => {
    if (!index.has(key)) index.set(key, new Set());
    index.get(key).add(i);
  }));
  const sourceKeys = whatsapp.map(card => phoneKeys(card, country || undefined));
  const sourceCounts = new Map();
  sourceKeys.flat().forEach(key => sourceCounts.set(key, (sourceCounts.get(key) || 0) + 1));
  const rows = whatsapp.map((card, id) => {
    const keys = sourceKeys[id];
    const matches = new Set(keys.flatMap(key => [...(index.get(key) || [])]));
    const target = matches.size === 1 ? [...matches][0] : null;
    const kind = !keys.length ? 'unmatchable' : matches.size > 1 || (target === null && keys.some(key => sourceCounts.get(key) > 1)) ? 'ambiguous' : target === null ? 'new' : 'matched';
    const photo = embeddedPhoto(card);
    const hasExistingPhoto = target !== null && values(icloud[target], 'PHOTO').some(item => item.value.trim().length > 0);
    const autoSelectPhoto = keys.length > 1 || (target !== null && targetKeys[target].length > 1) ||
      values(card, 'PHOTO').filter(item => item.value.trim()).length > 1 ||
      (target !== null && values(icloud[target], 'PHOTO').filter(item => item.value.trim()).length > 1);
    return { id, kind, target, card, photo, keys, hasExistingPhoto, autoSelectPhoto };
  });
  const targetGroups = new Map();
  rows.filter(row => row.kind === 'matched').forEach(row => {
    if (!targetGroups.has(row.target)) targetGroups.set(row.target, []);
    targetGroups.get(row.target).push(row);
  });
  for (const group of targetGroups.values()) {
    if (group.length < 2) continue;
    const selected = group.find(row => row.photo) || group[0];
    selected.autoSelectPhoto = true;
    group.forEach(row => {
      if (row !== selected) row.kind = 'combined';
    });
  }
  rows.forEach(row => {
    row.defaultAction = row.kind === 'matched'
      ? !row.photo ? 'keep' : !row.hasExistingPhoto ? 'auto' : row.autoSelectPhoto ? 'keep' : null
      : row.kind === 'new' ? null : 'skip';
    row.needsInput = row.defaultAction === null;
  });
  return {
    icloud,
    rows,
    preview: {
      existing: icloud.length,
      ...nameRepairSummary([...icloud, ...whatsapp]),
      rows: rows.map(row => ({
        id: row.id,
        kind: row.kind,
        name: displayName(row.card),
        numbers: row.keys.join(', '),
        targetName: row.target === null ? '' : displayName(icloud[row.target]),
        existingPhoto: row.target === null ? null : embeddedPhoto(icloud[row.target])?.preview || null,
        hasExistingPhoto: row.hasExistingPhoto,
        whatsappPhoto: row.photo?.preview || null,
        hasWhatsappPhoto: values(row.card, 'PHOTO').some(item => item.value.trim().length > 0),
        defaultAction: row.defaultAction,
        needsInput: row.needsInput
      }))
    }
  };
}

function serialize(card, photo, newContact = false, singlePhoto = false) {
  const selectedPhoto = singlePhoto ? values(card, 'PHOTO').find(item => item.value.trim()) : null;
  const lines = card.properties.filter(item =>
    (item.name !== 'PHOTO' || (!photo && (!singlePhoto || item === selectedPhoto))) &&
    !(newContact && item.name === 'UID')).map(item => item.raw);
  const end = lines.length - 1;
  if (newContact) lines.splice(end, 0, `UID:urn:uuid:${randomUUID()}`);
  if (photo) lines.splice(lines.length - 1, 0, foldLine(card.version === '4.0'
    ? `PHOTO:data:image/${photo.type.toLowerCase()};base64,${photo.base64}`
    : `PHOTO;ENCODING=b;TYPE=${photo.type}:${photo.base64}`));
  return lines.join('\r\n') + '\r\n';
}

function finishMerge(state, decisions) {
  if (!Array.isArray(decisions) || decisions.length !== state.rows.length) throw new Error('Review all contacts before saving.');
  const replacements = new Map();
  const additions = [];
  const singlePhotos = new Set();
  let updated = 0;
  let skipped = 0;
  let combined = 0;
  state.rows.forEach((row, i) => {
    const choice = decisions[i];
    if (!choice || choice.id !== row.id) throw new Error('Invalid merge review. Load the files again.');
    if (row.kind === 'matched') {
      if (row.defaultAction !== null && choice.action !== row.defaultAction) {
        throw new Error('This contact is handled automatically. Load the files again.');
      }
      if (row.autoSelectPhoto) singlePhotos.add(row.target);
      if (row.photo && (choice.action === 'whatsapp' || (choice.action === 'auto' && !row.hasExistingPhoto))) {
        replacements.set(row.target, row.photo);
        updated++;
      } else if (choice.action !== 'keep') {
        throw new Error('Choose which photo to keep when both contacts have a photo.');
      }
    } else if (row.kind === 'new') {
      if (choice.action === 'add') additions.push(row.card);
      else if (choice.action === 'skip') skipped++;
      else throw new Error('Choose whether to add each unmatched contact.');
    } else {
      if (choice.action !== 'skip') throw new Error('Ambiguous or unmatchable contacts must be skipped.');
      if (row.kind === 'combined') combined++;
      else skipped++;
    }
  });
  return {
    vcf: state.icloud.map((card, i) => serialize(card, replacements.get(i), false, singlePhotos.has(i))).join('') +
      additions.map(card => serialize(card, embeddedPhoto(card), true, true)).join(''),
    existing: state.icloud.length, updated, added: additions.length, skipped, combined
  };
}

module.exports = { prepareMerge, finishMerge, parseCards, normalizeCountry, phoneKeys, displayName, embeddedPhoto, values, serialize, nameRepairSummary };
