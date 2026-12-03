import { useState, useRef, useEffect } from 'react';
import styles from './CandelitFeed.module.css';
import { shouldAnimatePost, markPostRevealed } from '../lib/typedPosts';

export interface Post {
  id: string;
  board_id: string;
  author_type: 'human' | 'medium';
  handle: string;
  content: string;
  created_at: number;
}

export interface CandelitFeedProps {
  posts: Post[];
  handles: string[];
  mediumChanneling: boolean;
  mediumPersona: string | null;
  onSendPost: (content: string) => void;
  /** When set, the composer is disabled and this text explains why. */
  lockedReason?: string | null;
}

// ----- MediumPostContent -----------------------------------------------------
// Renders medium post text with a CSS typewriter animation.
// The --char-count custom property drives both the step count and the duration
// so the speed stays constant regardless of content length.

const MAX_STAGGER_MS = 45; // delay between letters
const MAX_REVEAL_MS = 5000; // cap on the stagger across a whole reply

// The medium's words materialise letter by letter out of a blur, each letter
// flickering once as it arrives (pure CSS, no per-frame React updates).
function MediumPostContent({ id, content, createdAt }: { id: string; content: string; createdAt: number }) {
  // Decided once per mount: only a post not yet revealed and recent enough
  // (not loaded history) animates.
  const [animate] = useState(() => shouldAnimatePost(id, createdAt));
  useEffect(() => {
    markPostRevealed(id);
  }, [id]);

  if (!animate) return <span>{content}</span>;

  const step = Math.min(MAX_STAGGER_MS, MAX_REVEAL_MS / Math.max(content.length, 1));
  let index = 0;
  // Words stay unbroken (inline-block); whitespace stays plain text so lines wrap normally.
  const parts = content.split(/(\s+)/).map((part, w) => {
    if (part === '' ) return null;
    if (/^\s+$/.test(part)) {
      index += part.length;
      return part;
    }
    const letters = Array.from(part).map((ch, c) => (
      <span key={c} className={styles.ghostChar} style={{ animationDelay: `${(index + c) * step}ms` }}>
        {ch}
      </span>
    ));
    index += part.length;
    return (
      <span key={w} className={styles.ghostWord}>
        {letters}
      </span>
    );
  });

  // Screen readers get the full text at once, not letter by letter.
  return (
    <span aria-label={content}>
      <span aria-hidden="true">{parts}</span>
    </span>
  );
}

// ----- PostLine --------------------------------------------------------------
// Raw IRC-style line: [01:23] <handle> text. No bubbles.

function PostLine({ post }: { post: Post }) {
  const isMedium = post.author_type === 'medium';
  const time = new Date(post.created_at);
  return (
    <p
      className={isMedium ? 'seance-candle-line seance-candle-medium' : 'seance-candle-line'}
      aria-label={`Post by ${post.handle}`}
    >
      <time dateTime={time.toISOString()} className="seance-candle-time">
        [{time.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false })}]
      </time>{' '}
      <span className="seance-candle-handle">{isMedium ? `<✦ ${post.handle} ✦>` : `<${post.handle}>`}</span>{' '}
      {isMedium ? <MediumPostContent id={post.id} content={post.content} createdAt={post.created_at} /> : post.content}
    </p>
  );
}

// ----- CandelitFeed ----------------------------------------------------------

export default function CandelitFeed({
  posts,
  handles,
  mediumChanneling,
  mediumPersona,
  onSendPost,
  lockedReason = null,
}: CandelitFeedProps) {
  const locked = lockedReason !== null;
  const [input, setInput] = useState('');
  const feedEndRef = useRef<HTMLDivElement>(null);

  // Auto-scroll to the latest post whenever the list changes.
  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [posts]);

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const trimmed = input.trim();
    if (locked || trimmed.length === 0 || trimmed.length > 1000) return;
    onSendPost(trimmed);
    setInput('');
  }

  const presenceText =
    handles.length === 0
      ? 'No souls present'
      : handles.length === 1
        ? `${handles[0]} is present`
        : `${handles.slice(0, -1).join(', ')} and ${handles[handles.length - 1]} are present`;

  return (
    <section className="seance-candle" aria-label="Candlelit séance feed">
      <header className="seance-candle-bar">
        <span>🕯 {presenceText}</span>
      </header>

      <div className="seance-candle-log" role="log" aria-label="Story feed" aria-live="polite">
        {posts.length === 0 && (
          <p className="seance-candle-empty">The room is silent. Begin the séance…</p>
        )}
        {posts.map((post) => (
          <PostLine key={post.id} post={post} />
        ))}
        {mediumChanneling && (
          <p className="seance-candle-medium" role="status" aria-live="polite">
            <span className={styles.channelingIndicator}>
              ✦ {mediumPersona ? `${mediumPersona} stirs…` : 'the medium stirs…'} ✦
            </span>
          </p>
        )}
        <div ref={feedEndRef} aria-hidden="true" />
      </div>

      <form onSubmit={handleSubmit} className="seance-candle-prompt" noValidate>
        <label htmlFor="candelit-post-input" className={styles.srOnly}>
          Your story fragment
        </label>
        <input
          id="candelit-post-input"
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={locked ? lockedReason : 'Whisper your fragment into the dark…'}
          disabled={locked}
          maxLength={1000}
          aria-describedby="candelit-char-count"
          autoComplete="off"
          spellCheck={false}
        />
        <span
          id="candelit-char-count"
          aria-live="polite"
          className={input.length > 900 ? 'seance-candle-count seance-candle-count-warn' : 'seance-candle-count'}
        >
          {input.length}/1000
        </span>
        <button
          type="submit"
          disabled={locked || input.trim().length === 0 || input.length > 1000}
          aria-label="Send story fragment"
        >
          Send
        </button>
      </form>
    </section>
  );
}
