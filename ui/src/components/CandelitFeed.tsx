import { useState, useRef, useEffect } from 'react';
import styles from './CandelitFeed.module.css';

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
}

// ----- MediumPostContent -----------------------------------------------------
// Renders medium post text with a CSS typewriter animation.
// The --char-count custom property drives both the step count and the duration
// so the speed stays constant regardless of content length.

function MediumPostContent({ content }: { content: string }) {
  const charCount = Math.max(content.length, 1);

  return (
    <span
      className={styles.mediumContent}
      style={{ '--char-count': charCount } as React.CSSProperties}
      aria-label={content}
    >
      {content}
    </span>
  );
}

// ----- PostCard --------------------------------------------------------------

function PostCard({ post }: { post: Post }) {
  const isMedium = post.author_type === 'medium';

  const cardStyle: React.CSSProperties = {
    marginBottom: '1rem',
    padding: '0.75rem 1rem',
    borderRadius: '6px',
    maxWidth: isMedium ? '80%' : '75%',
    ...(isMedium
      ? {
          // Medium posts: centered, atmospheric candle-glow styling
          alignSelf: 'center',
          margin: '1.25rem auto',
          background: 'rgba(255, 240, 200, 0.06)',
          border: '1px solid rgba(255, 220, 140, 0.25)',
          textAlign: 'center',
        }
      : {
          // Human posts: left-aligned
          alignSelf: 'flex-start',
          background: 'rgba(255, 255, 255, 0.04)',
          border: '1px solid rgba(255, 255, 255, 0.1)',
        }),
  };

  const handleStyle: React.CSSProperties = {
    fontSize: '0.7rem',
    marginBottom: '0.35rem',
    opacity: 0.6,
    textTransform: 'uppercase',
    letterSpacing: '0.08em',
    color: isMedium ? 'rgba(255, 220, 140, 0.9)' : 'rgba(200, 180, 255, 0.8)',
  };

  const contentStyle: React.CSSProperties = {
    fontSize: '0.9rem',
    lineHeight: 1.6,
    color: isMedium ? 'rgba(255, 240, 210, 0.95)' : 'rgba(230, 220, 255, 0.9)',
    fontStyle: isMedium ? 'italic' : 'normal',
  };

  const timeStyle: React.CSSProperties = {
    fontSize: '0.65rem',
    opacity: 0.4,
    marginTop: '0.3rem',
    display: 'block',
  };

  return (
    <article style={cardStyle} aria-label={`Post by ${post.handle}`}>
      <p style={handleStyle}>{isMedium ? `✦ ${post.handle} ✦` : post.handle}</p>
      <p style={contentStyle}>
        {isMedium ? (
          <MediumPostContent content={post.content} />
        ) : (
          post.content
        )}
      </p>
      <time
        dateTime={new Date(post.created_at).toISOString()}
        style={timeStyle}
      >
        {new Date(post.created_at).toLocaleTimeString(undefined, {
          hour: '2-digit',
          minute: '2-digit',
        })}
      </time>
    </article>
  );
}

// ----- CandelitFeed ----------------------------------------------------------

export default function CandelitFeed({
  posts,
  handles,
  mediumChanneling,
  mediumPersona,
  onSendPost,
}: CandelitFeedProps) {
  const [input, setInput] = useState('');
  const feedEndRef = useRef<HTMLDivElement>(null);

  // Auto-scroll to the latest post whenever the list changes.
  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [posts]);

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const trimmed = input.trim();
    if (trimmed.length === 0 || trimmed.length > 1000) return;
    onSendPost(trimmed);
    setInput('');
  }

  // Presence bar text
  const presenceText =
    handles.length === 0
      ? 'No souls present'
      : handles.length === 1
        ? `${handles[0]} is present`
        : `${handles.slice(0, -1).join(', ')} and ${handles[handles.length - 1]} are present`;

  const containerStyle: React.CSSProperties = {
    display: 'flex',
    flexDirection: 'column',
    height: '100%',
    fontFamily: "'Georgia', 'Times New Roman', serif",
  };

  const headerStyle: React.CSSProperties = {
    padding: '0.5rem 1rem',
    borderBottom: '1px solid rgba(255, 220, 140, 0.15)',
    fontSize: '0.75rem',
    color: 'rgba(255, 220, 140, 0.6)',
    letterSpacing: '0.06em',
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexShrink: 0,
  };

  const feedStyle: React.CSSProperties = {
    flex: 1,
    overflowY: 'auto',
    padding: '1rem',
    display: 'flex',
    flexDirection: 'column',
  };

  const channelingBarStyle: React.CSSProperties = {
    padding: '0.5rem 1rem',
    textAlign: 'center',
    fontSize: '0.8rem',
    color: 'rgba(255, 220, 140, 0.85)',
    letterSpacing: '0.12em',
    borderTop: '1px solid rgba(255, 220, 140, 0.1)',
    borderBottom: '1px solid rgba(255, 220, 140, 0.1)',
    flexShrink: 0,
  };

  const formStyle: React.CSSProperties = {
    padding: '0.75rem 1rem',
    borderTop: '1px solid rgba(255, 220, 140, 0.15)',
    display: 'flex',
    gap: '0.5rem',
    flexShrink: 0,
  };

  const inputStyle: React.CSSProperties = {
    flex: 1,
    background: 'rgba(255, 255, 255, 0.05)',
    border: '1px solid rgba(255, 220, 140, 0.25)',
    borderRadius: '4px',
    padding: '0.5rem 0.75rem',
    fontSize: '0.9rem',
    color: 'rgba(230, 220, 255, 0.95)',
    fontFamily: "'Georgia', 'Times New Roman', serif",
    outline: 'none',
  };

  const buttonStyle: React.CSSProperties = {
    padding: '0.5rem 1rem',
    background: 'rgba(255, 220, 140, 0.15)',
    border: '1px solid rgba(255, 220, 140, 0.35)',
    borderRadius: '4px',
    color: 'rgba(255, 240, 200, 0.9)',
    fontSize: '0.85rem',
    cursor: 'pointer',
    letterSpacing: '0.05em',
    fontFamily: "'Georgia', 'Times New Roman', serif",
    flexShrink: 0,
  };

  const charCountStyle: React.CSSProperties = {
    fontSize: '0.65rem',
    color:
      input.length > 900
        ? 'rgba(255, 100, 100, 0.8)'
        : 'rgba(255, 220, 140, 0.4)',
    alignSelf: 'center',
    flexShrink: 0,
  };

  return (
    <section style={containerStyle} aria-label="Candlelit séance feed">
      {/* Presence header */}
      <header style={headerStyle}>
        <span>🕯 {presenceText}</span>
      </header>

      {/* Channeling indicator */}
      {mediumChanneling && (
        <div style={channelingBarStyle} role="status" aria-live="polite">
          <span className={styles.channelingIndicator}>
            ✦ {mediumPersona ? `${mediumPersona} stirs…` : 'the medium stirs…'} ✦
          </span>
        </div>
      )}

      {/* Post feed */}
      <div style={feedStyle} role="log" aria-label="Story feed" aria-live="polite">
        {posts.length === 0 && (
          <p
            style={{
              textAlign: 'center',
              opacity: 0.4,
              fontSize: '0.85rem',
              marginTop: '2rem',
              fontStyle: 'italic',
            }}
          >
            The room is silent. Begin the séance…
          </p>
        )}
        {posts.map((post) => (
          <PostCard key={post.id} post={post} />
        ))}
        <div ref={feedEndRef} aria-hidden="true" />
      </div>

      {/* Compose form */}
      <form onSubmit={handleSubmit} style={formStyle} noValidate>
        <label htmlFor="candelit-post-input" className="sr-only">
          Your story fragment
        </label>
        <input
          id="candelit-post-input"
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Whisper your fragment into the dark…"
          maxLength={1000}
          aria-label="Your story fragment"
          aria-describedby="candelit-char-count"
          style={inputStyle}
          autoComplete="off"
          spellCheck={false}
        />
        <span id="candelit-char-count" style={charCountStyle} aria-live="polite">
          {input.length}/1000
        </span>
        <button
          type="submit"
          disabled={input.trim().length === 0 || input.length > 1000}
          style={buttonStyle}
          aria-label="Send story fragment"
        >
          Send
        </button>
      </form>
    </section>
  );
}
