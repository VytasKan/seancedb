import { useState, useCallback } from 'react';
import useBoardSocket from '../lib/useBoardSocket';
import { useBoard } from '../lib/useBoards';
import CandelitFeed from '../components/CandelitFeed';
import TerminalFeed from '../components/TerminalFeed';

type ViewMode = 'candlelit' | 'terminal';

export interface BoardViewProps {
  /** URL slug for the board, e.g. "dark-forest" */
  slug: string;
}

/**
 * Route-level board page. Owns the view-toggle state and a single
 * WebSocket connection; passes live state down to the active feed.
 *
 * Requirements: 3.2
 */
export default function BoardView({ slug }: BoardViewProps) {
  const [viewMode, setViewMode] = useState<ViewMode>('candlelit');

  // Single WebSocket connection — survives view toggles
  const { posts, handles, mediumChanneling, mediumPersona, connected, sendPost } =
    useBoardSocket(slug);

  // Board metadata (title, theme, persona)
  const { board, loading, error } = useBoard(slug);

  const handleNick = useCallback(async (name: string): Promise<void> => {
    await fetch('/api/sessions/me', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ handle: name }),
    });
  }, []);

  const [terminalCleared, setTerminalCleared] = useState(false);
  const handleClear = useCallback(() => {
    setTerminalCleared((v) => !v); // toggling signals TerminalFeed to reset its scroll buffer
  }, []);

  if (loading) {
    return (
      <main aria-busy="true" aria-label="Loading board">
        <p>Reaching into the beyond…</p>
      </main>
    );
  }

  if (error || board === null) {
    return (
      <main aria-label="Board not found">
        <p>This board has vanished into the ether.</p>
      </main>
    );
  }

  const sharedFeedProps = {
    posts,
    handles,
    mediumChanneling,
    mediumPersona,
  };

  return (
    <main aria-label={board.title}>
      {/* Board metadata header */}
      <header>
        <h1>{board.title}</h1>
        {board.theme_prompt && <p>{board.theme_prompt}</p>}
        {!connected && (
          <p role="status" aria-live="polite">
            Reconnecting to the séance…
          </p>
        )}
      </header>

      {/* View toggle — keyboard-accessible, ARIA-labelled */}
      <div role="group" aria-label="Feed view mode">
        <button
          type="button"
          aria-pressed={viewMode === 'candlelit'}
          aria-label="Candlelit view"
          onClick={() => setViewMode('candlelit')}
        >
          🕯 Candlelit
        </button>
        <button
          type="button"
          aria-pressed={viewMode === 'terminal'}
          aria-label="Terminal view"
          onClick={() => setViewMode('terminal')}
        >
          &#x25A0; Terminal
        </button>
      </div>

      {/* Active feed — same socket state, different rendering */}
      {viewMode === 'candlelit' ? (
        <CandelitFeed
          {...sharedFeedProps}
          onSendPost={sendPost}
        />
      ) : (
        <TerminalFeed
          {...sharedFeedProps}
          key={terminalCleared ? 'cleared' : 'active'}
          onSendPost={sendPost}
          onNick={handleNick}
          onClear={handleClear}
        />
      )}
    </main>
  );
}
