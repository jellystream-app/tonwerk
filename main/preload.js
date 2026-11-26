const { contextBridge, ipcRenderer } = require('electron')
const call = (n, ...a) => ipcRenderer.invoke(n, ...a).then(r => { if (r && r.err) throw new Error(r.err); return r.ok })
const on = (ch, f) => { const h = (_e, ...a) => f(...a); ipcRenderer.on(ch, h); return () => ipcRenderer.removeListener(ch, h) }
contextBridge.exposeInMainWorld('tw', { call, on })
