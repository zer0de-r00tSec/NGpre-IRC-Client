const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ngpre', {
  async call(name, args) {
    const { value, error } = await ipcRenderer.invoke('ngpre', name, args);
    if (error !== undefined) throw new Error(error);
    return value;
  },
  onEvent(fn) { ipcRenderer.on('event', (_, ev) => fn(ev)); },
  onStatus(fn) { ipcRenderer.on('status', (_, st) => fn(st)); },
});
