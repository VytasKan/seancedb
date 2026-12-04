import { useState } from 'react'
import type React from 'react'
import { useAppApi } from '@kirocrew/app-sdk'
import Lobby from './pages/Lobby'
import BoardView from './pages/BoardView'
import useSession from './lib/useSession'
import { setApiTransport } from './lib/api'
import './styles/room.css'
import SeanceButton from './components/SeanceButton'

// Entry point for the SéanceDB Kiro Crew app page.
// The app has one host route, so Lobby ↔ BoardView switching is local state.

// The page follows the dashboard theme; only the terminal view and the
// medium's posts carry custom styling (see styles/room.css).

export default function SeanceDB() {
  // Set during render so child effects (session, boards, stream) already use it.
  const api = useAppApi()
  setApiTransport((path, init) => api.raw(path, init))
  const { session, loading, error } = useSession()
  const [openSlug, setOpenSlug] = useState<string | null>(null)

  let body: React.ReactNode
  if (loading) {
    body = <p role="status">Lighting the candles…</p>
  } else if (error || !session) {
    body = (
      <div role="alert">
        <p>The spirits cannot reach you right now. Please try again in a moment.</p>
        {error && (
          <details style={{ marginTop: '0.75rem', fontSize: '0.85rem', opacity: 0.85 }}>
            <summary>What the spirits said</summary>
            <code style={{ whiteSpace: 'pre-wrap' }}>{error}</code>
          </details>
        )}
      </div>
    )
  } else if (openSlug) {
    body = (
      <>
        <div style={{ marginBottom: '0.75rem' }}>
          <SeanceButton type="button" onClick={() => setOpenSlug(null)}>
            ← Back to the boards
          </SeanceButton>
        </div>
        <BoardView slug={openSlug} />
      </>
    )
  } else {
    body = <Lobby onOpenBoard={setOpenSlug} />
  }

  return (
    <div className="seance-app">
    <div className="seance-book">
      <header className="seance-masthead">
        <h1>SéanceDB</h1>
        <p>{session ? `${session.sigil} You sit at the table as ${session.handle}` : 'The spirits are listening…'}</p>
      </header>
      <div className="px-6 pb-8 overflow-y-auto flex-1 min-h-0">
        <div className="seance-room">{body}</div>
      </div>
    </div>
    </div>
  )
}
