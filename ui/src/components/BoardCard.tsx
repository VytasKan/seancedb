import type React from 'react';
import { displayState, seatCounts, seatsLabel, type BoardStatus } from '../lib/boardState';
export interface BoardCardProps {
  id: string;
  slug: string;
  title: string;
  theme_prompt: string;
  medium_persona: string;
  post_count: number;
  /** Unix epoch milliseconds */
  last_activity_at: number;
  status: BoardStatus;
  max_participants?: number;
  participant_count?: number;
  /** Present only for the Host (spec 06 Req 7.3). */
  join_code?: string | null;
  /** Called instead of navigating when the card is activated (in-app routing). */
  onOpen?: (slug: string) => void;
}

/** Human-readable relative time, e.g. "just now", "5 minutes ago". */
export function formatRelativeTime(timestampMs: number, nowMs: number = Date.now()): string {
  const diffSec = Math.floor((nowMs - timestampMs) / 1000);
  if (!Number.isFinite(diffSec) || diffSec < 45) return 'just now';

  const units: Array<[string, number]> = [
    ['year', 31536000],
    ['month', 2592000],
    ['week', 604800],
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60],
  ];
  for (const [name, secs] of units) {
    if (diffSec >= secs) {
      const n = Math.floor(diffSec / secs);
      return `${n} ${name}${n === 1 ? '' : 's'} ago`;
    }
  }
  return 'just now';
}

const titleStyle: React.CSSProperties = {
  margin: '0 0 0.4rem',
  fontSize: '1rem',
};

const themeStyle: React.CSSProperties = {
  margin: '0 0 0.6rem',
  fontSize: '0.875rem',
  lineHeight: 1.5,
};

const personaStyle: React.CSSProperties = {
  margin: '0 0 0.6rem',
  fontSize: '0.8rem',
  fontStyle: 'italic',
};

const stateStyle: React.CSSProperties = {
  margin: '0 0 0.4rem',
  fontSize: '0.8rem',
};

const metaStyle: React.CSSProperties = {
  margin: 0,
  display: 'flex',
  justifyContent: 'space-between',
  gap: '0.5rem',
  fontSize: '0.75rem',
};

export default function BoardCard({
  slug,
  title,
  theme_prompt,
  medium_persona,
  post_count,
  last_activity_at,
  status,
  max_participants,
  participant_count,
  join_code,
  onOpen,
}: BoardCardProps) {
  const facts = { status, ...seatCounts({ max_participants, participant_count }) };
  const state = displayState(facts);
  const seats = seatsLabel(facts);
  const postLabel = `${post_count} ${post_count === 1 ? 'post' : 'posts'}`;
  const relative = formatRelativeTime(last_activity_at);

  return (
    <a
      href={`/board/${encodeURIComponent(slug)}`}
      className="seance-card-link"
      onClick={(e) => {
        if (!onOpen || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        onOpen(slug);
      }}
      aria-label={`Open board ${title}. ${state}. ${seats}.${join_code ? ` Join code ${join_code}.` : ''} ${postLabel}. Last activity ${relative}.`}
    >
      <article>
        <h3 style={titleStyle}>{title}</h3>
        <p style={stateStyle}>
          <strong>{state}</strong> · {seats}
        </p>
        <p style={themeStyle}>{theme_prompt}</p>
        <p style={personaStyle}>Medium: {medium_persona}</p>
        {join_code && (
          <p className="seance-card-code">
            Join Code: <code>{join_code}</code>
          </p>
        )}
        <p style={metaStyle}>
          <span>{postLabel}</span>
          <time dateTime={new Date(last_activity_at).toISOString()}>{relative}</time>
        </p>
      </article>
    </a>
  );
}
