'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { createRequire } = require('node:module');

async function loadHandlers(dialog) {
  const handlers = new Map();
  const mainPath = path.join(__dirname, '..', 'src', 'main.js');
  const realRequire = createRequire(mainPath);
  vm.runInNewContext(await fs.readFile(mainPath, 'utf8'), {
    require: name => name === 'electron' ? {
      app: { requestSingleInstanceLock: () => false, quit: () => {} },
      ipcMain: { handle: (name, handler) => handlers.set(name, handler) }, dialog
    } : realRequire(name),
    console, process, AbortController
  }, { filename: mainPath });
  return handlers;
}

test('merge file handlers save reviewed output and refuse to overwrite either input', async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'wavcf-merge-test-'));
  try {
    const base = 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:iCloud\r\nTEL:+12025550123\r\nEMAIL:keep@example.test\r\nEND:VCARD\r\n';
    const source = 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:New contact\r\nTEL:+442079460123\r\nEND:VCARD\r\n';
    const files = [path.join(folder, 'icloud.vcf'), path.join(folder, 'whatsapp.vcf')];
    await fs.writeFile(files[0], base);
    await fs.writeFile(files[1], source);
    let openIndex = 0;
    let outputPath = path.join(folder, 'merged.vcf');
    const handlers = await loadHandlers({
      showOpenDialog: async () => ({ canceled: false, filePaths: [files[openIndex++]] }),
      showSaveDialog: async () => ({ canceled: false, filePath: outputPath })
    });
    const preview = await handlers.get('merge-load')(null, '');
    assert.equal(preview.existing, 1);
    assert.equal(preview.rows[0].kind, 'new');
    const summary = await handlers.get('merge-save')(null, [{ id: 0, action: 'add' }]);
    assert.equal(summary.added, 1);
    assert.equal(summary.existing, 1);
    const saved = await fs.readFile(outputPath, 'utf8');
    assert.ok(saved.startsWith(base));
    assert.match(saved, /FN:New contact/);
    for (const file of files) {
      outputPath = file;
      await assert.rejects(handlers.get('merge-save')(null, [{ id: 0, action: 'add' }]), /source VCF|source files|source VCF files/);
    }
    assert.equal(await fs.readFile(files[0], 'utf8'), base);
    assert.equal(await fs.readFile(files[1], 'utf8'), source);
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
});

test('canceling file selection clears the previous merge instead of saving stale contacts', async () => {
  const handlers = await loadHandlers({
    showOpenDialog: async () => ({ canceled: true })
  });
  const result = await handlers.get('merge-load')(null, '');
  assert.equal(result.canceled, true);
  await assert.rejects(handlers.get('merge-save')(null, []), /Select the iCloud/);
});

test('loads every selected numbered WhatsApp part including files with a BOM', async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'wavcf-parts-test-'));
  try {
    const files = ['icloud.vcf', 'wa.part-001.vcf', 'wa.part-002.vcf'].map(name => path.join(folder, name));
    for (let i = 0; i < files.length; i++) {
      await fs.writeFile(files[i], `\uFEFFBEGIN:VCARD\r\nVERSION:3.0\r\nFN:Contact ${i}\r\nTEL:+1202555012${i}\r\nEND:VCARD\r\n`);
    }
    let index = 0;
    const handlers = await loadHandlers({
      showOpenDialog: async () => ({ canceled: false, filePaths: index++ === 0 ? [files[0]] : files.slice(1) })
    });

    const preview = await handlers.get('merge-load')(null, '');
    assert.equal(preview.existing, 1);
    assert.equal(preview.rows.length, 2);
    assert.equal(preview.files.length, 3);
    assert.equal(preview.rows[1].name, 'Contact 2');
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
});

test('multi-file combine enforces five files and protects every source while saving approved duplicates', async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'wavcf-combine-test-'));
  try {
    const files = Array.from({ length: 5 }, (_unused, i) => path.join(folder, `contacts-${i}.vcf`));
    const texts = files.map((_file, i) => `BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Contact ${i}\r\nEMAIL:${i < 2 ? 'duplicate' : i}@example.test\r\nEND:VCARD\r\n`);
    texts[0] = texts[0].replace('FN:Contact 0', 'N:Contact 0;;;;');
    await Promise.all(files.map((file, i) => fs.writeFile(file, texts[i])));
    let selected = files;
    let outputPath = path.join(folder, 'combined.vcf');
    const handlers = await loadHandlers({
      showOpenDialog: async () => ({ canceled: false, filePaths: selected }),
      showSaveDialog: async () => ({ canceled: false, filePath: outputPath })
    });
    const loaded = await handlers.get('combine-load')(null, '');
    assert.equal(loaded.total, 5);
    assert.equal(loaded.rows.length, 1);
    assert.equal(loaded.repairedNames, 1);
    assert.equal(loaded.unnamedContacts, 0);
    assert.equal(loaded.rows[0].members[0].name, 'Contact 0');
    const decisions = [{ id: 0, action: 'merge', primary: 1 }];
    const summary = await handlers.get('combine-save')(null, decisions);
    assert.equal(summary.exported, 4);
    assert.equal(summary.mergedGroups, 1);
    assert.match(await fs.readFile(outputPath, 'utf8'), /FN:Contact 1/);
    for (let i = 0; i < files.length; i++) {
      outputPath = files[i];
      await assert.rejects(handlers.get('combine-save')(null, decisions), /source VCF files/);
      assert.equal(await fs.readFile(files[i], 'utf8'), texts[i]);
    }
    selected = [...files, files[0]];
    await assert.rejects(handlers.get('combine-load')(null, ''), /five VCF/);
    await assert.rejects(handlers.get('combine-save')(null, decisions), /Select up to five/);
    selected = [files[0], files[0]];
    await assert.rejects(handlers.get('combine-load')(null, ''), /only once/);
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
});

test('canceled and malformed combine loads cannot save stale data', async () => {
  const handlers = await loadHandlers({ showOpenDialog: async () => ({ canceled: true }) });
  assert.equal((await handlers.get('combine-load')(null, '')).canceled, true);
  await assert.rejects(handlers.get('combine-save')(null, []), /Select up to five/);
  await assert.rejects(handlers.get('combine-load')(null, null), /Invalid country/);
});
