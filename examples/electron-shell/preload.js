// The only thing the page may call: three functions that keep the login tokens in the main process.
// @saolabs/client picks this up as `window.saolaSecureStorage` (ElectronSafeStorage) and uses it for the Bearer session.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('saolaSecureStorage', {
    get: key => ipcRenderer.invoke('saola:secure-get', key),
    set: (key, value) => ipcRenderer.invoke('saola:secure-set', key, value),
    delete: key => ipcRenderer.invoke('saola:secure-delete', key),
});
