import { useState, useEffect } from 'react';
import type React from 'react';
import BoardCard from '../components/BoardCard';
import LegendCard from '../components/LegendCard';
import { useBoards } from '../lib/useBoards';
import type { Legend } from '../lib/useBoards';
import { apiFetch, codeFromHash, errorFrom } from '../lib/api';
import { Input, Card, ContentSkeleton, EmptyState } from '@kirocrew/app-sdk/ui';
import SeanceButton from '../components/SeanceButton';

const TITLE_MAX = 200;
const THEME_MAX = 200;
const PERSONA_MAX = 500;

function BoardSection({
  id,
  heading,
  scope,
  empty,
  onOpenBoard,
}: {
  id: string;
  heading: string;
  scope: 'mine' | 'public' | 'archived';
  empty: string;
  onOpenBoard?: (slug: string) => void;
}) {
  const { boards, loading, error } = useBoards(scope);
  return (
    <section aria-labelledby={id} style={{ marginBottom: '2rem' }}>
      <h2 id={id}>{heading}</h2>
      {loading ? (
        <div role="status" aria-live="polite" aria-label={`Loading ${heading}`}>
          <span className="sr-only">Loading {heading}…</span>
          <ContentSkeleton rows={2} />
        </div>
      ) : error ? (
        <p role="alert">Could not load {heading}: {errorMessage(error)}</p>
      ) : boards.length === 0 ? (
        <EmptyState icon="🕯" title={empty} subtitle="" />
      ) : (
        <ul style={gridStyle}>
          {boards.map((b) => (
            <li key={b.id}>
              <BoardCard {...b} onOpen={onOpenBoard} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const gridStyle: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
  gap: '1.25rem',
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
  const [legends, setLegends] = useState<Legend[]>([]);
  const [legendsError, setLegendsError] = useState(false);
  const [startingKey, setStartingKey] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [joining, setJoining] = useState(false);
  const [lobbyError, setLobbyError] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [theme, setTheme] = useState('');
  const [persona, setPersona] = useState('');
  const [seats, setSeats] = useState(4);
  const [visibility, setVisibility] = useState<'private' | 'public'>('private');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    apiFetch('/legends')
      .then((res) => {
        if (!res.ok) throw new Error(String(res.status));
        return res.json() as Promise<Legend[]>;
      })
      .then((data) => {
        if (!cancelled) setLegends(data);
      })
      .catch(() => {
        if (!cancelled) setLegendsError(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function joinWithCode(raw: string): Promise<void> {
    setLobbyError(null);
    setJoining(true);
    try {
      const res = await apiFetch('/boards/join-code', { method: 'POST', body: JSON.stringify({ code: raw }) });
      if (!res.ok) {
        setLobbyError(await errorFrom(res, `No table answers to that code (${res.status}).`));
        return;
      }
      const { slug } = (await res.json()) as { slug: string };
      setCode('');
      onOpenBoard?.(slug);
    } catch {
      setLobbyError('The veil is thick. Try again shortly.');
    } finally {
      setJoining(false);
    }
  }

  // A share link (`#/join/CODE`) joins on arrival.
  useEffect(() => {
    const fromLink = codeFromHash(typeof location !== 'undefined' ? location.hash : '');
    if (fromLink) void joinWithCode(fromLink);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function startLegend(key: string): Promise<void> {
    setLobbyError(null);
    setStartingKey(key);
    try {
      const res = await apiFetch(`/legends/${encodeURIComponent(key)}/start`, { method: 'POST' });
      if (!res.ok) {
        setLobbyError(await errorFrom(res, `Could not start the legend (${res.status}).`));
        return;
      }
      const { board } = (await res.json()) as { board: { slug: string } };
      onOpenBoard?.(board.slug);
    } catch {
      setLobbyError('The veil is thick. Try again shortly.');
    } finally {
      setStartingKey(null);
    }
  }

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
        body: JSON.stringify({
          title,
          theme_prompt: theme,
          medium_persona: persona,
          max_participants: seats,
          visibility,
        }),
      });
      if (!res.ok) throw new Error(await errorFrom(res, `Could not create the board (${res.status}).`));
      const { board } = (await res.json()) as { board: { slug: string } };
      setTitle('');
      setTheme('');
      setPersona('');
      // The Host opens the table, then takes a seat there, which opens the séance.
      onOpenBoard?.(board.slug);
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main>
      <BoardSection
        id="mine-heading"
        heading="Your Active Sessions"
        scope="mine"
        empty="No candle burns for you yet. Start a Legend below."
        onOpenBoard={onOpenBoard}
      />
      <section aria-labelledby="legends-heading" style={{ marginBottom: '2rem' }}>
        <h2 id="legends-heading">Start from a Legend</h2>
        <p>Each Legend lights a fresh, private table. Share its Join Code with a few friends.</p>
        {legendsError ? (
          <p role="alert">The Legends are out of reach for now.</p>
        ) : (
          <ul style={gridStyle}>
            {legends.map((l) => (
              <li key={l.key}>
                <LegendCard legendKey={l.key} title={l.title} blurb={l.blurb} busy={startingKey !== null} onStart={(k) => void startLegend(k)} />
              </li>
            ))}
          </ul>
        )}
        {lobbyError && <p role="alert">{lobbyError}</p>}
      </section>

      <section aria-label="Host a Custom Séance" style={{ marginBottom: '2rem' }}>
        <details className="seance-disclosure">
        <summary>Host a Custom Séance</summary>
        <Card>
          <form onSubmit={handleSubmit} noValidate>
            <div style={fieldStyle}>
              <label htmlFor="board-title">Title</label>
              <Input
                id="board-title"
                type="text"
                placeholder="e.g., The Blackwood Manor"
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
                placeholder="e.g., A dinner party where the host never arrives."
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
                placeholder="e.g., A maid who only tells the truth."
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
            <div style={fieldStyle}>
              <label htmlFor="board-visibility">Who can find this table</label>
              <select
                id="board-visibility"
                value={visibility}
                onChange={(e) => setVisibility(e.target.value === 'public' ? 'public' : 'private')}
                disabled={submitting}
              >
                <option value="private">Private: only people with the Join Code</option>
                <option value="public">Public: listed for strangers to join</option>
              </select>
            </div>
            {formError && (
              <p role="alert" id="create-board-error">
                {formError}
              </p>
            )}
            <SeanceButton type="submit" primary disabled={submitting} aria-busy={submitting}>
              {submitting ? 'Summoning…' : 'Host Séance'}
            </SeanceButton>
          </form>
        </Card>
        </details>
      </section>

      <section aria-labelledby="join-code-heading" style={{ marginBottom: '2rem' }}>
        <h2 id="join-code-heading">Have a Join Code?</h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void joinWithCode(code);
          }}
        >
          <label htmlFor="join-code-input" style={{ display: 'block', marginBottom: '0.4rem' }}>
            Join Code (for example LANTERN-4271)
          </label>
          <div className="seance-join-row">
            <Input
              id="join-code-input"
              type="text"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              maxLength={24}
              autoComplete="off"
              disabled={joining}
            />
            <SeanceButton type="submit" primary disabled={joining || code.trim() === ''} aria-busy={joining}>
              Take a seat
            </SeanceButton>
          </div>
        </form>
      </section>

      <BoardSection
        id="public-heading"
        heading="Public Tables"
        scope="public"
        empty="No public tables are looking for players"
        onOpenBoard={onOpenBoard}
      />
      <BoardSection
        id="archived-heading"
        heading="Archived Stories"
        scope="archived"
        empty="No finished stories yet"
        onOpenBoard={onOpenBoard}
      />
    </main>
  );
}
