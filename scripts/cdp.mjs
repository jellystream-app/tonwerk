// Entwicklungshilfe: Screenshot, JS ausführen, Konsole lesen über den Electron-Debugport (Start mit --remote-debugging-port=9333). CDP_URL=tw://app wählt die Hauptseite.
// Aufruf: node cdp.mjs shot out.png | eval "js" | console [sek] | click "css"
import fs from 'node:fs'
const PORT = +(process.env.CDP_PORT || 9333)
const pages = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()
const pg = pages.find(x => x.type === 'page' && (!process.env.CDP_URL || x.url.startsWith(process.env.CDP_URL)))
const ws = new WebSocket(pg.webSocketDebuggerUrl)
await new Promise(r => (ws.onopen = r))
let n = 0; const wait = new Map(); const events = []
ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id && wait.has(d.id)) { wait.get(d.id)(d); wait.delete(d.id) } else events.push(d) }
const call = (method, params = {}) => new Promise(r => { const id = ++n; wait.set(id, r); ws.send(JSON.stringify({ id, method, params })) })
const [, , cmd, a1, a2] = process.argv
const show = e => {
  if (e.method === 'Runtime.consoleAPICalled') console.log('console.' + e.params.type, e.params.args.map(x => x.value ?? x.description ?? '').join(' ').slice(0, 300))
  else if (e.method === 'Runtime.exceptionThrown') console.log('EXC', JSON.stringify(e.params.exceptionDetails).slice(0, 400))
  else if (e.method === 'Log.entryAdded') console.log('log', e.params.entry.level, e.params.entry.text.slice(0, 300))
}
if (cmd === 'shot') {
  const r = await call('Page.captureScreenshot', { format: 'png' })
  fs.writeFileSync(a1, Buffer.from(r.result.data, 'base64')); console.log('ok', a1)
} else if (cmd === 'eval') {
  const r = await call('Runtime.evaluate', { expression: a1, awaitPromise: true, returnByValue: true })
  console.log(JSON.stringify(r.result?.result ?? r, null, 0).slice(0, 4000))
} else if (cmd === 'click') {
  const r = await call('Runtime.evaluate', { expression: `(()=>{const e=document.querySelector(${JSON.stringify(a1)});if(!e)return 'nicht gefunden';e.click();return 'ok'})()`, returnByValue: true })
  console.log(r.result.result.value)
} else if (cmd === 'console') {
  await call('Runtime.enable'); await call('Log.enable')
  await new Promise(r => setTimeout(r, (+a1 || 3) * 1000))
  events.forEach(show)
}
ws.close(); process.exit(0)
