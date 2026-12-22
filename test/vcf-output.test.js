'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { MAX_VCF_BYTES, splitVcf, saveVcf } = require('../src/vcf-output');

const smallCard = 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Small\r\nEND:VCARD\r\n';

function cardOfSize(size) {
  const start = 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Large\r\nPHOTO;ENCODING=b;TYPE=JPEG:/9j/\r\nNOTE:';
  const end = '\r\nEND:VCARD\r\n';
  const remaining = size - Buffer.byteLength(start + end);
  return start + 'é'.repeat(Math.floor(remaining / 2)) + 'x'.repeat(remaining % 2) + end;
}

test('enforces the actual 5,000,000-byte threshold and keeps whole UTF-8 cards and photos', () => {
  const exact = cardOfSize(MAX_VCF_BYTES);
  assert.equal(Buffer.byteLength(exact), 5_000_000);
  assert.deepEqual(splitVcf(exact), [exact]);
  const parts = splitVcf(exact + smallCard);
  assert.equal(parts.length, 2);
  assert.equal(parts.join(''), exact + smallCard);
  assert.ok(parts.every(part => Buffer.byteLength(part) <= 5_000_000));
  assert.ok(parts[0].includes('PHOTO;ENCODING=b;TYPE=JPEG:/9j/'));
  assert.ok(parts.every(part => part.startsWith('BEGIN:VCARD\r\n') && part.endsWith('END:VCARD\r\n')));
  assert.throws(() => splitVcf(cardOfSize(MAX_VCF_BYTES + 1)), /single contact exceeds/);
});

test('writes numbered files without overwriting existing parts', async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'wavcf-split-test-'));
  try {
    const data = cardOfSize(2_500_001) + cardOfSize(2_500_001);
    const output = path.join(folder, 'contacts.vcf');
    const files = await saveVcf(output, data);
    assert.deepEqual(files.map(file => path.basename(file)), ['contacts.part-001.vcf', 'contacts.part-002.vcf']);
    let restored = '';
    for (const file of files) {
      assert.ok((await fs.stat(file)).size <= MAX_VCF_BYTES);
      restored += await fs.readFile(file, 'utf8');
    }
    assert.equal(restored, data);
    await assert.rejects(fs.stat(output), { code: 'ENOENT' });
    await assert.rejects(saveVcf(output, data), /already exists/);
    assert.equal(await fs.readFile(files[0], 'utf8'), cardOfSize(2_500_001));
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
});

test('protects source files even if a generated part would use the source filename', async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'wavcf-protect-test-'));
  try {
    const source = path.join(folder, 'contacts.part-001.vcf');
    await fs.writeFile(source, smallCard);
    const data = cardOfSize(2_500_001) + cardOfSize(2_500_001);
    await assert.rejects(saveVcf(path.join(folder, 'contacts.vcf'), data, [source]), /source VCF files/);
    assert.equal(await fs.readFile(source, 'utf8'), smallCard);
    await assert.rejects(fs.stat(path.join(folder, 'contacts.part-002.vcf')), { code: 'ENOENT' });
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
});

test('rejects malformed or empty output instead of dropping incomplete contacts', () => {
  assert.throws(() => splitVcf(''), /empty or malformed/);
  assert.throws(() => splitVcf(smallCard + 'BEGIN:VCARD\r\nFN:Incomplete'), /malformed/);
});
