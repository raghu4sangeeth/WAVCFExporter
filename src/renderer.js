'use strict';

const connect = document.getElementById('connect');
const exportButton = document.getElementById('export');
const qrContainer = document.getElementById('qr-container');
const status = document.getElementById('status');
const progress = document.getElementById('progress');
const result = document.getElementById('result');
let connected = false;

connect.addEventListener('click', async () => {
  connect.disabled = true;
  status.className = '';
  status.textContent = 'Starting WhatsApp. This may take a minute...';
  try {
    await window.exporter.connect();
  } catch (error) {
    status.className = 'error';
    status.textContent = error.message;
    connect.disabled = false;
  }
});

window.exporter.onQr(image => {
  document.getElementById('qr').src = image;
  qrContainer.hidden = false;
  status.textContent = 'Scan this QR code with WhatsApp.';
});

window.exporter.onStatus(state => {
  status.textContent = state.text;
  status.className = state.kind === 'error' ? 'error' : '';
  connected = state.kind === 'ready';
  exportButton.disabled = !connected;
  qrContainer.hidden = true;
});

window.exporter.onProgress(counts => {
  progress.textContent = `Processing ${counts.processed} of ${counts.total} contacts...`;
});

exportButton.addEventListener('click', async () => {
  exportButton.disabled = true;
  result.textContent = '';
  result.className = '';
  progress.textContent = '';
  try {
    const summary = await window.exporter.exportContacts();
    if (!summary.canceled) {
      progress.textContent = '';
      result.textContent = `Saved ${summary.exported} contacts in ${summary.files.length} VCF file(s), each at most 5 MB: ${summary.withPhoto} with photos, ${summary.withoutPhoto} without photos (${summary.photoErrors} photo retrieval errors). Skipped ${summary.skipped} without a phone number or with a duplicate number.`;
    }
  } catch (error) {
    progress.textContent = '';
    result.className = 'error';
    result.textContent = error.message;
  } finally {
    exportButton.disabled = !connected;
  }
});
