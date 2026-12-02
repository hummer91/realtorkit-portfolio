// Demo entry point (public copy). Runs the production Express app on a fictional
// database, with the demo collector and a mock AI gateway in place of the outside world.
//   HOST (default 127.0.0.1), PORT (default 3180), STATE_DIRECTORY (default ./output),
//   DEMO_RESET_MINUTES (default 60; 0 keeps visitor changes and the database across restarts)
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { hashPassword } from './server/auth/password.js'
import { DEMO_DATA_KEY, marketTick, prepareDemoStore, resetDemoStore } from './demo/seed.js'
import { DEMO_GATEWAY_TOKEN, demoRoutes } from './demo/routes.js'

const root = path.dirname(fileURLToPath(import.meta.url))
const host = process.env.HOST || '127.0.0.1'
const port = process.env.PORT === undefined ? 3180 : Number(process.env.PORT)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT')
const resetMinutes = process.env.DEMO_RESET_MINUTES === undefined ? 60 : Number(process.env.DEMO_RESET_MINUTES)
if (!Number.isInteger(resetMinutes) || resetMinutes < 0) throw new Error('Invalid DEMO_RESET_MINUTES')
if (!existsSync(path.join(root, 'dist/index.html'))) {
  console.error('dist/ 가 없습니다. 먼저 `npm run build` 를 실행하세요 (`npm start` 는 빌드까지 합니다).')
  process.exit(1)
}

// The mock gateway is served by this same process, so the AI client makes a real HTTP call
// to it without leaving the machine.
const loopback = ['0.0.0.0', '::', ''].includes(host) ? '127.0.0.1' : host.includes(':') ? `[${host}]` : host
process.env.RTK_AI_GATEWAY_URL = `http://${loopback}:${port}/api/demo/gateway`
process.env.RTK_AI_GATEWAY_TOKEN = DEMO_GATEWAY_TOKEN

const { createApp } = await import('./server/app.js')
const { openStore } = await import('./server/db.js')
const stateDir = (process.env.STATE_DIRECTORY || path.join(root, 'output')).split(':')[0]
const filename = prepareDemoStore(stateDir, { fresh: resetMinutes > 0 })
const store = openStore({ filename })
const shutdown = new AbortController()
const app = createApp({
  store,
  dataKey: DEMO_DATA_KEY,
  // Demo account shown on the login screen. The secret is new on every start.
  authConfig: { adminId: 'demo', passwordHash: hashPassword('demo'), sessionSecret: randomBytes(32).toString('hex') },
  demoRoutes: demoRoutes({ marketTick, resetMinutes }),
  adCopySignal: shutdown.signal,
  messagePolishSignal: shutdown.signal,
})
if (resetMinutes > 0) setInterval(() => {
  try { resetDemoStore(store, filename); console.log('demo data reset') }
  catch (error) { console.error('demo data reset failed:', error.message) }
}, resetMinutes * 60000).unref()
const server = app.listen(port, host, () => console.log(`RealtorKit demo: http://${loopback}:${port}  (demo / demo)`))
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
  shutdown.abort()
  server.close(() => store.close())
})
server.on('error', error => { store.close(); console.error(error.message); process.exitCode = 1 })
