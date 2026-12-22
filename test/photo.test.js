'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { getPhoto } = require('../src/photo');

test('accepts a WhatsApp JPEG and verifies its bytes', async () => {
  const original = global.fetch;
  const bytes = Buffer.from([0xff, 0xd8, 0xff, 0x01]);
  global.fetch = async () => new Response(bytes);
  try {
    const photo = await getPhoto('https://pps.whatsapp.net/photo');
    assert.equal(photo.type, 'JPEG');
    assert.deepEqual(photo.data, bytes);
  } finally {
    global.fetch = original;
  }
});

test('rejects untrusted URLs and non-image content', async () => {
  await assert.rejects(getPhoto('https://whatsapp.net.attacker.example/photo'), /not an allowed/);
  const original = global.fetch;
  global.fetch = async () => new Response('not an image');
  try {
    await assert.rejects(getPhoto('https://pps.whatsapp.net/photo'), /not a JPEG or PNG/);
  } finally {
    global.fetch = original;
  }
});

test('checks redirects against the allowed hosts', async () => {
  const original = global.fetch;
  global.fetch = async () => new Response(null, { status: 302, headers: { location: 'https://example.com/image' } });
  try {
    await assert.rejects(getPhoto('https://pps.whatsapp.net/photo'), /not an allowed/);
  } finally {
    global.fetch = original;
  }
});
