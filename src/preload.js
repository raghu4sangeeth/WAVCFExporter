'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('exporter', {
  connect: () => ipcRenderer.invoke('connect'),
  exportContacts: () => ipcRenderer.invoke('export'),
  loadMerge: country => ipcRenderer.invoke('merge-load', country),
  saveMerge: decisions => ipcRenderer.invoke('merge-save', decisions),
  loadCombine: country => ipcRenderer.invoke('combine-load', country),
  saveCombine: decisions => ipcRenderer.invoke('combine-save', decisions),
  onQr: callback => ipcRenderer.on('qr', (_event, image) => callback(image)),
  onStatus: callback => ipcRenderer.on('status', (_event, status) => callback(status)),
  onProgress: callback => ipcRenderer.on('progress', (_event, progress) => callback(progress))
});
