import express from 'express'
import { createServer } from 'http'
import cookieParser from 'cookie-parser'
import Database from 'better-sqlite3'
import { initSchema } from './db/schema.js'
import { makeSessionsRouter } from './routes/sessions.js'
import { makeBoardsRouter } from './routes/boards.js'
import { makeLegendsRouter } from './routes/legends.js'
import { makePostsRouter } from './routes/posts.js'
import { configureMedium, triggerMedium } from './medium/orchestrator.js'
import { makeOptionalSession, makeRequireSession } from './lib/session-middleware.js'
import { makeProxyAuth } from './lib/proxy-auth.js'
import type { RawBodyRequest } from './lib/proxy-auth.js'
import { makeEventsRouter } from './realtime/sse.js'
import { setCrewAgentCall } from './medium/agent.js'
import { crewAgentCallFromEnv } from './medium/crew-transport.js'
import path from 'path'
import fs from 'fs'

const app = express()
const server = createServer(app)

// ---------------------------------------------------------------------------
// Database
// ---------------------------------------------------------------------------

// Inside Kiro Crew, persist to the app's data directory so boards survive
// backend restarts. Outside it, default to an in-memory database.
function defaultDbPath(): string {
  const home = process.env.KIROCREW_HOME;
  const app = process.env.KIROCREW_APP_NAME;
  if (!home || !app) return ':memory:';
  const dir = path.join(home, 'apps', app, 'data');
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, 'seancedb.sqlite');
}
const DB_PATH = process.env.SEANCEDB_DB_PATH ?? defaultDbPath();
const db = new Database(DB_PATH);
initSchema(db);
configureMedium(db);
// Inside Kiro Crew the Medium runs as the app's own agent through the gateway.
const crewAgentCall = crewAgentCallFromEnv()
setCrewAgentCall(crewAgentCall)
console.log(`[medium] agent transport: ${crewAgentCall ? 'kiro crew' : 'not configured'}`)

// ---------------------------------------------------------------------------
// Middleware
// ---------------------------------------------------------------------------

// Keep the raw bytes: the gateway's proxy signature covers the exact body.
app.use(
  express.json({
    verify: (req, _res, buf) => {
      ;(req as unknown as RawBodyRequest).rawBody = Buffer.from(buf)
    },
  }),
)
// One line per API request (method, path, status) for diagnosing the proxy path.
// Never logs headers, bodies or query strings.
app.use((req, res, next) => {
  const path = req.path
  if (path !== '/health') {
    res.on('finish', () => console.log(`[http] ${req.method} ${path} ${res.statusCode}`))
  }
  next()
})
app.use(makeProxyAuth(process.env.KIROCREW_PROXY_SECRET))
app.use(cookieParser())

// ---------------------------------------------------------------------------
// Health check — required by app.json backend.healthCheck
// ---------------------------------------------------------------------------

app.get('/health', (_req, res) => {
  res.json({ status: 'ok' })
})

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

app.use('/api', makeSessionsRouter(db))

app.use(
  '/api',
  makeBoardsRouter(db, makeRequireSession(db), undefined, undefined, makeOptionalSession(db)),
)
app.use('/api', makeLegendsRouter(db, makeRequireSession(db)))

app.use('/api', makePostsRouter(db, makeRequireSession(db), triggerMedium))
app.use('/api', makeEventsRouter(db, makeRequireSession(db)))

const PORT = process.env.PORT ? parseInt(process.env.PORT) : 3001

server.listen(PORT, '127.0.0.1', () => {
  console.log(`SéanceDB server listening on http://127.0.0.1:${PORT}`)
})

export default server
