import express from 'express'
import { createServer } from 'http'
import cookieParser from 'cookie-parser'
import Database from 'better-sqlite3'
import { initSchema } from './db/schema.js'
import { makeSessionsRouter } from './routes/sessions.js'

const app = express()
const server = createServer(app)

// ---------------------------------------------------------------------------
// Database
// ---------------------------------------------------------------------------

const DB_PATH = process.env.SEANCEDB_DB_PATH ?? ':memory:';
const db = new Database(DB_PATH);
initSchema(db);

// ---------------------------------------------------------------------------
// Middleware
// ---------------------------------------------------------------------------

app.use(express.json())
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

// Boards router (spec 01) — register with requireSession on write endpoints when implemented:
// import { makeBoardsRouter } from './routes/boards.js'
// app.use('/api', makeBoardsRouter(db, makeRequireSession(db)))

const PORT = process.env.PORT ? parseInt(process.env.PORT) : 3001

server.listen(PORT, '127.0.0.1', () => {
  console.log(`SéanceDB server listening on http://127.0.0.1:${PORT}`)
})

export default server
