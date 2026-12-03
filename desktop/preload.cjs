const { contextBridge, ipcRenderer } = require('electron');

if (process.isMainFrame) {
  contextBridge.exposeInMainWorld('compositorDesktop', {
    monitors: () => ipcRenderer.invoke('show:monitors'),
  });
}
