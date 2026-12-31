// All the page gets from Electron. It runs apart from the page (contextIsolation), so
// bridge.js on the page's side makes the globals that src/ui expects out of this.

const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('pearguardDesktop', {
  clock24h: process.argv.includes('--clock24h'),
  call: (method, args) => ipcRenderer.invoke('bare-call', { method, args }),
  onEvent: (cb) => { ipcRenderer.on('bare-event', (_event, msg) => cb(msg.event, msg.data)) },
})
