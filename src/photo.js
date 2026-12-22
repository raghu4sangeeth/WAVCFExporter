'use strict';

const MAX_BYTES = 5 * 1024 * 1024;
const allowedDomains = ['whatsapp.net', 'whatsapp.com', 'fbcdn.net', 'facebook.com'];

async function getPhoto(url) {
  for (let redirects = 0; redirects < 4; redirects++) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || !allowedDomains.some(domain => parsed.hostname === domain || parsed.hostname.endsWith(`.${domain}`))) {
      throw new Error('Photo URL is not an allowed HTTPS address');
    }
    const response = await fetch(parsed, { redirect: 'manual', signal: AbortSignal.timeout(20000) });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) throw new Error('Photo redirect has no destination');
      url = new URL(location, parsed).href;
      continue;
    }
    if (!response.ok) throw new Error(`Photo request failed (HTTP ${response.status})`);
    const length = Number(response.headers.get('content-length'));
    if (length > MAX_BYTES) throw new Error('Photo exceeds the 5 MB limit');
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > MAX_BYTES) throw new Error('Photo exceeds the 5 MB limit');
        chunks.push(Buffer.from(value));
      }
    } finally {
      await reader.cancel();
    }
    const data = Buffer.concat(chunks);
    let type;
    if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) type = 'JPEG';
    else if (data.length >= 8 && data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) type = 'PNG';
    else throw new Error('Photo is not a JPEG or PNG image');
    return { type, data };
  }
  throw new Error('Too many photo redirects');
}

module.exports = { getPhoto };
