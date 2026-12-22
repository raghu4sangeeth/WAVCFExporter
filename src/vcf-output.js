'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const MAX_VCF_BYTES = 5_000_000;

function splitVcf(vcf, limit = MAX_VCF_BYTES) {
  const parts = [];
  let cards = [];
  let size = 0;
  let offset = 0;
  const pattern = /^BEGIN:VCARD\r\n[\s\S]*?^END:VCARD\r\n/gmi;
  for (const match of vcf.matchAll(pattern)) {
    if (match.index !== offset) throw new Error('Cannot split malformed vCard output.');
    offset += match[0].length;
    const bytes = Buffer.byteLength(match[0], 'utf8');
    if (bytes > limit) throw new Error(`A single contact exceeds the ${limit.toLocaleString('en-US')}-byte file limit. Its photo cannot be split across files.`);
    if (size + bytes > limit) {
      parts.push(cards.join(''));
      cards = [];
      size = 0;
    }
    cards.push(match[0]);
    size += bytes;
  }
  if (offset !== vcf.length || !cards.length) throw new Error('Cannot split empty or malformed vCard output.');
  parts.push(cards.join(''));
  return parts;
}

async function statIfExists(file) {
  try {
    return await fs.stat(file, { bigint: true });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

async function saveVcf(filePath, vcf, protectedPaths = []) {
  const parts = splitVcf(vcf);
  const extension = path.extname(filePath);
  const base = extension.toLowerCase() === '.vcf' ? filePath.slice(0, -extension.length) : filePath;
  const files = parts.length === 1 ? [filePath] : parts.map((_part, index) => `${base}.part-${String(index + 1).padStart(3, '0')}.vcf`);
  const sources = await Promise.all(protectedPaths.map(async file => ({
    path: path.resolve(file).toLowerCase(), stat: await fs.stat(file, { bigint: true })
  })));
  for (const file of files) {
    const stat = await statIfExists(file);
    if (sources.some(source => source.path === path.resolve(file).toLowerCase() ||
      (stat && source.stat.ino === stat.ino && source.stat.dev === stat.dev))) {
      throw new Error('Choose a new output file. The source VCF files must remain unchanged.');
    }
    if (parts.length > 1 && stat) throw new Error(`Split output already exists: ${path.basename(file)}. Choose a different base filename.`);
  }
  if (parts.length === 1) {
    await fs.writeFile(files[0], parts[0], 'utf8');
  } else {
    const created = [];
    try {
      for (let i = 0; i < files.length; i++) {
        const handle = await fs.open(files[i], 'wx');
        created.push(files[i]);
        try {
          await handle.writeFile(parts[i], 'utf8');
        } finally {
          await handle.close();
        }
      }
    } catch (error) {
      const failures = [];
      for (const file of created) {
        try {
          await fs.unlink(file);
        } catch (cleanupError) {
          failures.push(`${path.basename(file)}: ${cleanupError.message}`);
        }
      }
      if (failures.length) throw new Error(`${error.message}. Could not remove incomplete output: ${failures.join('; ')}`);
      throw error;
    }
  }
  return files;
}

module.exports = { MAX_VCF_BYTES, splitVcf, saveVcf };
