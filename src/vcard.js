'use strict';

function escapeText(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n')
    .replace(/;/g, '\\;').replace(/,/g, '\\,');
}

function foldLine(line) {
  const lines = [];
  let part = '';
  let bytes = 0;
  for (const character of line) {
    const length = Buffer.byteLength(character, 'utf8');
    if (bytes + length > 75) {
      lines.push(part);
      part = ' ';
      bytes = 1;
    }
    part += character;
    bytes += length;
  }
  lines.push(part);
  return lines.join('\r\n');
}

function card({ name, number, photo }) {
  if (!/^\+[1-9]\d{6,14}$/.test(number)) {
    throw new Error('Invalid international phone number');
  }
  const safeName = escapeText(name || number);
  const lines = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    `FN:${safeName}`,
    `N:${safeName};;;;`,
    `TEL;TYPE=CELL:${number}`
  ];
  if (photo) {
    if (!['JPEG', 'PNG'].includes(photo.type) || !Buffer.isBuffer(photo.data) || !photo.data.length) {
      throw new Error('Invalid contact photo');
    }
    lines.push(`PHOTO;ENCODING=b;TYPE=${photo.type}:${photo.data.toString('base64')}`);
  }
  lines.push('END:VCARD');
  return lines.map(foldLine).join('\r\n') + '\r\n';
}

module.exports = { card, foldLine, escapeText };
