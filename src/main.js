'use strict';

const { app, BrowserWindow, dialog, ipcMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const QRCode = require('qrcode');
const { Client, LocalAuth } = require('whatsapp-web.js');
const { exportContacts } = require('./exporter');
const { getPhoto } = require('./photo');
const { stopSession } = require('./session');
const { prepareMerge, finishMerge } = require('./merge');
const { prepareCombine, finishCombine } = require('./combine');
const { saveVcf } = require('./vcf-output');

let window;
let client;
let sessionAbort;
let sessionStop;
let ready = false;
let exporting = false;
let shuttingDown = false;
let mergeState;
let combineState;

function send(channel, data) {
  if (window && !window.isDestroyed()) window.webContents.send(channel, data);
}

function stopCurrentSession() {
  if (!sessionStop) sessionStop = stopSession(client, sessionAbort);
  return sessionStop;
}

function browserPath() {
  const roots = [process.env['PROGRAMFILES(X86)'], process.env.PROGRAMFILES, process.env.LOCALAPPDATA].filter(Boolean);
  const candidates = roots.flatMap(root => [
    path.join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe')
  ]);
  return candidates.find(candidate => fs.existsSync(candidate));
}

async function connect() {
  if (client) throw new Error('Already connecting or connected. Restart the app to reconnect.');
  const executablePath = browserPath();
  if (!executablePath) throw new Error('Microsoft Edge or Google Chrome was not found. Install one and restart the app.');
  const controller = new AbortController();
  const current = new Client({
    authStrategy: new LocalAuth({ dataPath: path.join(app.getPath('userData'), 'whatsapp-session') }),
    webVersionCache: { type: 'none' },
    puppeteer: { headless: true, executablePath, signal: controller.signal }
  });
  client = current;
  sessionAbort = controller;
  current.on('qr', async qr => {
    try {
      const image = await QRCode.toDataURL(qr, { margin: 2, width: 300 });
      if (client === current) send('qr', image);
    } catch (error) {
      send('status', { kind: 'error', text: `Could not display the QR code: ${error.message}` });
    }
  });
  current.on('authenticated', () => send('status', { kind: 'working', text: 'Linked. Loading WhatsApp contacts...' }));
  current.on('ready', () => {
    ready = true;
    send('status', { kind: 'ready', text: 'Connected. Your contacts are ready to export.' });
  });
  current.on('auth_failure', message => {
    ready = false;
    send('status', { kind: 'error', text: `WhatsApp authentication failed: ${message}. Restart the app to try again.` });
  });
  current.on('disconnected', reason => {
    ready = false;
    send('status', { kind: 'error', text: `WhatsApp disconnected: ${reason}. Restart the app to reconnect.` });
  });
  current.initialize().catch(async error => {
    ready = false;
    if (shuttingDown) return;
    let cleanupError;
    try {
      await stopCurrentSession();
    } catch (error) {
      cleanupError = error;
    }
    const cleanupMessage = cleanupError ? ` Browser cleanup also failed: ${cleanupError.message}.` : '';
    send('status', { kind: 'error', text: `Could not start WhatsApp: ${error.message}.${cleanupMessage} Restart the app to try again.` });
  });
}

ipcMain.handle('connect', async () => {
  await connect();
});

ipcMain.handle('export', async () => {
  if (!ready || !client) throw new Error('Connect WhatsApp first.');
  if (exporting) throw new Error('An export is already in progress.');
  exporting = true;
  try {
    const { canceled, filePath } = await dialog.showSaveDialog(window, {
      title: 'Save WhatsApp contacts',
      defaultPath: 'whatsapp-contacts.vcf',
      filters: [{ name: 'vCard contacts', extensions: ['vcf'] }]
    });
    if (canceled || !filePath) return { canceled: true };
    const result = await exportContacts(client, getPhoto, progress => send('progress', progress));
    if (!ready) throw new Error('WhatsApp disconnected during export. No file was saved.');
    if (!result.exported) throw new Error(`No contacts could be exported. ${result.skipped} contacts were skipped because their phone numbers were unavailable or duplicated.`);
    const files = await saveVcf(filePath, result.vcf);
    const { vcf, ...summary } = result;
    return { ...summary, files };
  } finally {
    exporting = false;
  }
});

ipcMain.handle('merge-load', async (_event, country) => {
  mergeState = undefined;
  if (typeof country !== 'string') throw new Error('Invalid country code.');
  const sources = [];
  const inputs = [];
  for (const title of ['Select the iCloud contacts VCF (the base to preserve)', 'Select the WhatsApp contacts VCF']) {
    const selection = await dialog.showOpenDialog(window, {
      title, properties: ['openFile', 'multiSelections'], filters: [{ name: 'vCard contacts', extensions: ['vcf'] }]
    });
    if (selection.canceled) return { canceled: true };
    const texts = [];
    let bytes = 0n;
    for (const selected of selection.filePaths) {
      const file = await fs.promises.realpath(selected);
      const stat = await fs.promises.stat(file, { bigint: true });
      bytes += stat.size;
      if (bytes > 64n * 1024n * 1024n) throw new Error('Each selected contact set must be smaller than 64 MB in total.');
      if (sources.some(source => source.stat.ino === stat.ino && source.stat.dev === stat.dev)) {
        throw new Error('Select different files for iCloud and WhatsApp, without duplicate parts.');
      }
      sources.push({ file, stat });
      texts.push((await fs.promises.readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
    }
    inputs.push(texts.join('\r\n'));
  }
  const prepared = prepareMerge(inputs[0], inputs[1], country);
  mergeState = { ...prepared, sources };
  return { ...prepared.preview, files: sources.map(source => path.basename(source.file)) };
});

ipcMain.handle('merge-save', async (_event, decisions) => {
  if (!mergeState) throw new Error('Select the iCloud and WhatsApp VCF files first.');
  const state = mergeState;
  const merged = finishMerge(state, decisions);
  const { canceled, filePath } = await dialog.showSaveDialog(window, {
    title: 'Save a new merged VCF (do not overwrite your backups)',
    defaultPath: 'icloud-whatsapp-merged.vcf',
    filters: [{ name: 'vCard contacts', extensions: ['vcf'] }]
  });
  if (canceled || !filePath) return { canceled: true };
  const files = await saveVcf(filePath, merged.vcf, state.sources.map(source => source.file));
  const { vcf, ...summary } = merged;
  return { ...summary, files };
});

ipcMain.handle('combine-load', async (_event, country) => {
  combineState = undefined;
  if (typeof country !== 'string') throw new Error('Invalid country code.');
  const selection = await dialog.showOpenDialog(window, {
    title: 'Select up to five VCF files to combine',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'vCard contacts', extensions: ['vcf'] }]
  });
  if (selection.canceled) return { canceled: true };
  if (selection.filePaths.length < 1 || selection.filePaths.length > 5) throw new Error('Select between one and five VCF files at once.');
  const sources = [];
  const inputs = [];
  let bytes = 0n;
  for (const selected of selection.filePaths) {
    const file = await fs.promises.realpath(selected);
    const stat = await fs.promises.stat(file, { bigint: true });
    bytes += stat.size;
    if (bytes > 64n * 1024n * 1024n) throw new Error('The selected VCF files must not exceed 64 MiB in total.');
    if (sources.some(source => source.stat.ino === stat.ino && source.stat.dev === stat.dev)) throw new Error('Select each VCF file only once.');
    sources.push({ file, stat });
    inputs.push({ name: path.basename(file), text: await fs.promises.readFile(file, 'utf8') });
  }
  const prepared = prepareCombine(inputs, country);
  combineState = { ...prepared, sources };
  return { ...prepared.preview, files: sources.map(source => path.basename(source.file)) };
});

ipcMain.handle('combine-save', async (_event, decisions) => {
  if (!combineState) throw new Error('Select up to five VCF files first.');
  const state = combineState;
  const combined = finishCombine(state, decisions);
  const { canceled, filePath } = await dialog.showSaveDialog(window, {
    title: 'Save combined contacts without overwriting your sources',
    defaultPath: 'combined-contacts.vcf',
    filters: [{ name: 'vCard contacts', extensions: ['vcf'] }]
  });
  if (canceled || !filePath) return { canceled: true };
  const files = await saveVcf(filePath, combined.vcf, state.sources.map(source => source.file));
  const { vcf, ...summary } = combined;
  return { ...summary, files };
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (window) {
      if (window.isMinimized()) window.restore();
      window.focus();
    }
  });

  app.whenReady().then(() => {
    window = new BrowserWindow({
      width: 1180, height: 820, minWidth: 620, minHeight: 620,
      title: 'WAVCFExporter',
      autoHideMenuBar: true,
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.loadFile(path.join(__dirname, 'index.html'));
  });

  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', event => {
    if (client && !shuttingDown) {
      event.preventDefault();
      shuttingDown = true;
      stopCurrentSession().catch(error => console.error('Could not close the WhatsApp browser:', error.message))
        .finally(() => app.quit());
    }
  });
}
