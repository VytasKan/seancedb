import { useState, useMemo } from 'react';
import type React from 'react';
import BoardCard from '../components/BoardCard';
import { useBoards } from '../lib/useBoards';
import type { BoardSummary } from '../lib/useBoards';
import { apiFetch } from '../lib/api';
import { Btn, Input, Card, ContentSkeleton, EmptyState } from '@kirocrew/app-sdk/ui';

const TITLE_MAX = 200;
const THEME_MAX = 200;
const PERSONA_MAX = 500;

const gridStyle: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
  gap: '1rem',
  listStyle: 'none',
  margin: 0,
  padding: 0,
};

const fieldStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '0.25rem',
  marginBottom: '0.75rem',
};

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'The spirits are silent. Please try again.';
}

function validate(title: string, theme: string, persona: string, seats: number): string | null {
  if (title.trim().length < 1 || title.length > TITLE_MAX)
    return `Title must be 1–${TITLE_MAX} characters.`;
  if (theme.trim().length < 1 || theme.length > THEME_MAX)
    return `Theme must be 1–${THEME_MAX} characters.`;
  if (persona.trim().length < 1 || persona.length > PERSONA_MAX)
    return `Medium persona must be 1–${PERSONA_MAX} characters.`;
  if (!Number.isInteger(seats) || seats < 1 || seats > 8) return 'Seats must be a whole number from 1 to 8.';
  return null;
}

export interface LobbyProps {
  /** Opens a board inside the app instead of navigating the host page. */
  onOpenBoard?: (slug: string) => void;
}

export default function Lobby({ onOpenBoard }: LobbyProps = {}) {
  const { boards, loading, error } = useBoards();
  const [created, setCreated] = useState<BoardSummary[]>([]);

  const [title, setTitle] = useState('');
  const [theme, setTheme] = useState('');
  const [persona, setPersona] = useState('');
  const [seats, setSeats] = useState(4);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Newly created boards are prepended; drop duplicates if the fetched list already has them.
  const allBoards = useMemo(() => {
    const createdIds = new Set(created.map((b) => b.id));
    return [...created, ...boards.filter((b) => !createdIds.has(b.id))];
  }, [created, boards]);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFormError(null);

    const invalid = validate(title, theme, persona, seats);
    if (invalid) {
      setFormError(invalid);
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch('/boards', {
        method: 'POST',
        body: JSON.stringify({ title, theme_prompt: theme, medium_persona: persona, max_participants: seats }),
      });
      if (!res.ok) {
        let msg = `Could not create the board (${res.status}).`;
        try {
          const body = (await res.json()) as { error?: string };
          if (body.error) msg = body.error;
        } catch {
          /* keep default message */
        }
        throw new Error(msg);
      }
      const { board } = (await res.json()) as {
        board: Omit<BoardSummary, 'post_count'> & Partial<BoardSummary>;
      };
      const summary: BoardSummary = {
        id: board.id,
        slug: board.slug,
        title: board.title,
        theme_prompt: board.theme_prompt,
        medium_persona: board.medium_persona,
        post_count: 0,
        last_activity_at: board.last_activity_at,
        status: board.status ?? 'open',
        max_participants: board.max_participants ?? seats,
        participant_count: 0,
      };
      setCreated((prev) => [summary, ...prev]);
      setTitle('');
      setTheme('');
      setPersona('');
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main>
      <section aria-labelledby="create-board-heading" style={{ marginBottom: '2rem' }}>
        <h2 id="create-board-heading">Create Board</h2>
        <Card>
        <form onSubmit={handleSubmit} noValidate>
          <div style={fieldStyle}>
            <label htmlFor="board-title">Title</label>
            <Input
              id="board-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={TITLE_MAX}
              required
              disabled={submitting}
              autoComplete="off"
            />
            <small>{title.length}/{TITLE_MAX}</small>
          </div>

          <div style={fieldStyle}>
            <label htmlFor="board-theme">Theme</label>
            <Input
              id="board-theme"
              type="text"
              value={theme}
              onChange={(e) => setTheme(e.target.value)}
              maxLength={THEME_MAX}
              required
              disabled={submitting}
              autoComplete="off"
            />
            <small>{theme.length}/{THEME_MAX}</small>
          </div>

          <div style={fieldStyle}>
            <label htmlFor="board-persona">Medium persona</label>
            <textarea
              id="board-persona"
              value={persona}
              onChange={(e) => setPersona(e.target.value)}
              maxLength={PERSONA_MAX}
              rows={4}
              required
              disabled={submitting}
            />
            <small>{persona.length}/{PERSONA_MAX}</small>
          </div>

          <div style={fieldStyle}>
            <label htmlFor="board-seats">Seats at the table (1–8)</label>
            <Input
              id="board-seats"
              type="number"
              min={1}
              max={8}
              step={1}
              value={seats}
              onChange={(e) => setSeats(Number(e.target.value))}
              disabled={submitting}
            />
          </div>
          {formError && (
            <p role="alert" id="create-board-error">
              {formError}
            </p>
          )}

          <Btn type="submit" primary disabled={submitting} aria-busy={submitting}>
            {submitting ? 'Summoning…' : 'Create Board'}
          </Btn>
        </form>
        </Card>
      </section>

      <section aria-labelledby="boards-heading">
        <h2 id="boards-heading">Boards</h2>

        {loading ? (
          <div role="status" aria-live="polite" aria-label="Loading boards">
            <span className="sr-only">Loading boards…</span>
            <ContentSkeleton rows={3} />
          </div>
        ) : error ? (
          <p role="alert">Could not load boards: {errorMessage(error)}</p>
        ) : allBoards.length === 0 ? (
          <EmptyState icon="🕯" title="No boards yet" subtitle="Be the first to open the séance." />
        ) : (
          <ul style={gridStyle}>
            {allBoards.map((b) => (
              <li key={b.id}>
                <BoardCard {...b} onOpen={onOpenBoard} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
