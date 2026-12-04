import { useState, useCallback, useEffect, useMemo } from 'react';
import useBoardSocket, { type Post } from '../lib/useBoardSocket';
import { useBoard } from '../lib/useBoards';
import CandelitFeed from '../components/CandelitFeed';
import TerminalFeed from '../components/TerminalFeed';
import JoinCodeBox from '../components/JoinCodeBox';
import { apiFetch, errorFrom } from '../lib/api';
import {
  canJoin,
  canSnuff,
  composerLock,
  displayState,
  seatsLabel,
  type ViewerRole,
} from '../lib/boardState';
import { SegmentedControl, ContentSkeleton } from '@kirocrew/app-sdk/ui';
import SeanceButton from '../components/SeanceButton';

type ViewMode = 'candlelit' | 'terminal';

/** `/me` response: the role plus the table's visibility and, for the host and players, its Join Code. */
interface ViewerInfo extends ViewerRole {
  visibility?: 'private' | 'public';
  join_code?: string | null;
}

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
  const {
    posts,
    handles,
    mediumChanneling,
    mediumPersona,
    connected,
    sendPost,
    closed: socketClosed,
    participantCount,
    tableStatus,
  } = useBoardSocket(slug);

  // Board metadata (title, theme, persona)
  const { board, loading, error } = useBoard(slug);

  // The viewer's seat and creator status (no ids leave the server).
  const [role, setRole] = useState<ViewerInfo>({ is_participant: false, is_creator: false });
  const [tableError, setTableError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmingSnuff, setConfirmingSnuff] = useState(false);
  const [joinedCount, setJoinedCount] = useState<number | null>(null);

  const loadRole = useCallback(async (): Promise<void> => {
    try {
      const res = await apiFetch(`/boards/${encodeURIComponent(slug)}/me`);
      if (res.ok) setRole((await res.json()) as ViewerInfo);
    } catch {
      /* role stays at its safe default: not seated, not creator */
    }
  }, [slug]);
  useEffect(() => {
    void loadRole();
  }, [loadRole]);

  async function tableAction(action: 'join' | 'close'): Promise<void> {
    setBusy(true);
    setTableError(null);
    try {
      const res = await apiFetch(`/boards/${encodeURIComponent(slug)}/${action}`, { method: 'POST' });
      if (!res.ok) {
        let msg = `The spirits refused (${res.status}).`;
        try {
          const body = (await res.json()) as { error?: string };
          if (body.error) msg = body.error;
        } catch {
          /* keep default */
        }
        setTableError(msg);
        return;
      }
      if (action === 'join') {
        const body = (await res.json()) as { board?: { participant_count?: number } };
        if (typeof body.board?.participant_count === 'number') setJoinedCount(body.board.participant_count);
      }
      setConfirmingSnuff(false);
      await loadRole();
    } catch {
      setTableError('The veil is thick. Try again shortly.');
    } finally {
      setBusy(false);
    }
  }

  async function toggleVisibility(next: 'private' | 'public'): Promise<void> {
    setBusy(true);
    setTableError(null);
    try {
      const res = await apiFetch(`/boards/${encodeURIComponent(slug)}`, {
        method: 'PATCH',
        body: JSON.stringify({ visibility: next }),
      });
      if (!res.ok) setTableError(await errorFrom(res, `The spirits refused (${res.status}).`));
      else await loadRole();
    } catch {
      setTableError('The veil is thick. Try again shortly.');
    } finally {
      setBusy(false);
    }
  }
  const handleNick = useCallback(async (name: string): Promise<void> => {
    await apiFetch('/sessions/me', {
      method: 'PATCH',
      body: JSON.stringify({ handle: name }),
    });
  }, []);

  // `/clear` hides what was on screen; it never deletes posts.
  const [terminalClearedAt, setTerminalClearedAt] = useState<number | null>(null);
  const handleClear = useCallback(() => {
    setTerminalClearedAt(Date.now());
  }, []);

  // Seed the feed with the persisted window (<=100, oldest-first), then append
  // live posts from the socket, deduplicated by id.
  const mergedPosts = useMemo<Post[]>(() => {
    if (!board) return posts;
    const seen = new Set<string>();
    const merged: Post[] = [];
    for (const p of board.posts) {
      seen.add(p.id);
      merged.push({ ...p, board_id: board.id });
    }
    for (const p of posts) {
      if (!seen.has(p.id)) {
        seen.add(p.id);
        merged.push(p);
      }
    }
    return merged.sort((a, b) => a.created_at - b.created_at);
  }, [board, posts]);

  if (loading) {
    return (
      <main aria-busy="true" aria-label="Loading board">
        <p role="status">Reaching into the beyond…</p>
        <div aria-hidden="true" data-testid="board-skeleton">
          <ContentSkeleton rows={4} />
        </div>
      </main>
    );
  }

  if (board === null) {
    return (
      <main aria-label={error ? 'Board unavailable' : 'Board not found'}>
        <h1>{error ? 'The veil is thick tonight' : '404'}</h1>
        <p role="alert">
          {error
            ? 'This board could not be reached. Try again shortly.'
            : 'This board has vanished into the ether.'}
        </p>
      </main>
    );
  }

  // Live events win over the page-load snapshot.
  const status = socketClosed ? 'closed' : (tableStatus ?? board.status);
  const facts = {
    status,
    max_participants: board.max_participants,
    participant_count: Math.max(participantCount ?? 0, joinedCount ?? 0, board.participant_count),
  };
  const state = displayState(facts);
  const lockedReason = composerLock(facts, role);

  const sharedFeedProps = {
    posts: mergedPosts,
    handles,
    mediumChanneling,
    mediumPersona,
  };

  return (
    <main aria-label={board.title}>
      {/* Board metadata header */}
      <header className="seance-board-header">
        <h1>{board.title}</h1>
        {board.theme_prompt && (
          <p>
            <strong>Theme:</strong> {board.theme_prompt}
          </p>
        )}
        {board.medium_persona && (
          <p>
            <strong>Medium:</strong> {board.medium_persona}
          </p>
        )}
        <p data-testid="table-state">
          <strong>{state}</strong> · {seatsLabel(facts)}
        </p>
        {role.join_code && status !== 'closed' && <JoinCodeBox code={role.join_code} />}
        {role.is_creator && status !== 'closed' && role.visibility && (
          <p>
            <strong>Table is {role.visibility === 'public' ? 'public' : 'private'}.</strong>{' '}
            <SeanceButton
              type="button"
             
              disabled={busy}
              onClick={() => void toggleVisibility(role.visibility === 'public' ? 'private' : 'public')}
            >
              {role.visibility === 'public' ? 'Make private' : 'Make public'}
            </SeanceButton>
          </p>
        )}
        {canJoin(facts, role) && (
          <SeanceButton primary disabled={busy} aria-busy={busy} onClick={() => void tableAction('join')}>
            Join Table
          </SeanceButton>
        )}
        {canSnuff(facts, role) &&
          (confirmingSnuff ? (
            <div role="alertdialog" aria-label="Confirm snuffing the candle">
              <p>Snuff the candle? The Medium will speak a last epilogue and the table closes for good.</p>
              <SeanceButton primary disabled={busy} aria-busy={busy} onClick={() => void tableAction('close')}>
                Yes, snuff it
              </SeanceButton>{' '}
              <SeanceButton disabled={busy} onClick={() => setConfirmingSnuff(false)}>
                Keep it burning
              </SeanceButton>
            </div>
          ) : (
            <SeanceButton disabled={busy} onClick={() => setConfirmingSnuff(true)} aria-label="Snuff Candle (end session)">
              🕯 Snuff Candle
            </SeanceButton>
          ))}
        {status === 'closed' && (
          <p role="status">The candle is out. This séance is over; the story remains to be read.</p>
        )}
        {tableError && <p role="alert">{tableError}</p>}
        {!connected && (
          <p role="status" aria-live="polite">
            Reconnecting to the séance…
          </p>
        )}
      </header>

      {/* View toggle: the host's segmented control, keyboard-accessible */}
      <div style={{ margin: '0.75rem 0 1rem' }}>
        <SegmentedControl<ViewMode>
          ariaLabel="Feed view mode"
          value={viewMode}
          onChange={setViewMode}
          segments={[
            { key: 'candlelit', label: '🕯 Candlelit' },
            { key: 'terminal', label: '■ Terminal' },
          ]}
        />
      </div>

      {/* Active feed — same socket state, different rendering */}
      {viewMode === 'candlelit' ? (
        <CandelitFeed
          {...sharedFeedProps}
          lockedReason={lockedReason}
          onSendPost={sendPost}
        />
      ) : (
        <TerminalFeed
          {...sharedFeedProps}
          clearedAt={terminalClearedAt}
          lockedReason={lockedReason}
          title={board.title}
          onSendPost={sendPost}
          onNick={handleNick}
          onClear={handleClear}
        />
      )}
    </main>
  );
}
