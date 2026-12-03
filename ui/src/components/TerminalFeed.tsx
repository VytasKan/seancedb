import { useEffect, useRef, useState } from 'react';
import type { Post } from '../lib/useBoardSocket';
import { shouldAnimatePost, markPostRevealed } from '../lib/typedPosts';

export interface TerminalFeedProps {
  posts: Post[];
  handles: string[];
  mediumChanneling: boolean;
  mediumPersona: string | null;
  onSendPost: (content: string, summon?: boolean) => void;
  onNick: (name: string) => void;
  onClear: () => void;
  /** Posts created at or before this time (Unix ms) are hidden by `/clear`. */
  clearedAt?: number | null;
  /** Board title shown in the terminal's title bar. */
  title?: string;
  /** When set, the prompt is disabled and this text explains why. */
  lockedReason?: string | null;
}

export type ParsedCommand =
  | { type: 'nick'; name: string }
  | { type: 'who' }
  | { type: 'summon'; content: string }
  | { type: 'clear' }
  | { type: 'post'; content: string };

/**
 * Parse a terminal input line into a command. Pure function.
 * Command names are case-sensitive and must be followed by whitespace or end of input.
 * `/nick` and `/summon` with no argument yield an empty `name` / `content`.
 * Anything else, including unknown slash commands, is a post.
 */
export function parseTerminalInput(input: string): ParsedCommand {
  const match = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(input.trim());
  if (match) {
    const arg = (match[2] ?? '').trim();
    switch (match[1]) {
      case 'nick':
        return { type: 'nick', name: arg };
      case 'who':
        return { type: 'who' };
      case 'summon':
        return { type: 'summon', content: arg };
      case 'clear':
        return { type: 'clear' };
    }
  }
  return { type: 'post', content: input };
}

const CHAR_DELAY_MS = 40;
const MAX_TYPE_MS = 6000;

/** Types a medium line out once; history and replays after a view toggle show it whole. */
function TypewriterText({ id, text, createdAt }: { id: string; text: string; createdAt: number }) {
  const [animate] = useState(() => shouldAnimatePost(id, createdAt));
  const [count, setCount] = useState(animate ? 0 : text.length);
  const endRef = useRef<HTMLSpanElement | null>(null);
  const delay = Math.min(CHAR_DELAY_MS, MAX_TYPE_MS / Math.max(text.length, 1));

  useEffect(() => {
    markPostRevealed(id);
  }, [id]);

  useEffect(() => {
    if (count >= text.length) return;
    const t = setTimeout(() => setCount((c) => c + 1), delay);
    return () => clearTimeout(t);
  }, [count, text, delay]);

  // Keep the line being typed in view when it wraps onto a new row.
  useEffect(() => {
    if (animate && count < text.length) endRef.current?.scrollIntoView({ block: 'nearest' });
  }, [animate, count, text.length]);

  return (
    <span aria-label={text}>
      {text.slice(0, count)}
      <span ref={endRef} />
    </span>
  );
}

function formatClock(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

const HELP_LINE = '*** commands: /nick <name>  /who  /summon [text]  /clear';

/** Phosphor-green BBS/IRC terminal feed with slash command support. */
export default function TerminalFeed({
  posts,
  handles,
  mediumChanneling,
  mediumPersona,
  onSendPost,
  onNick,
  onClear,
  clearedAt = null,
  title,
  lockedReason = null,
}: TerminalFeedProps) {
  const locked = lockedReason !== null;
  const [systemLines, setSystemLines] = useState<string[]>([]);
  const logRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const visible = clearedAt === null ? posts : posts.filter((p) => p.created_at > clearedAt);

  // Keep the newest line in view, like a real terminal.
  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [visible.length, systemLines.length, mediumChanneling]);

  function handleSubmit(raw: string): boolean {
    if (locked || !raw.trim()) return false;
    const cmd = parseTerminalInput(raw);
    switch (cmd.type) {
      case 'nick':
        if (cmd.name) {
          onNick(cmd.name);
          setSystemLines((l) => [...l, `*** you are now known as ${cmd.name}`]);
        } else {
          setSystemLines((l) => [...l, '*** usage: /nick <name>']);
        }
        break;
      case 'who':
        setSystemLines((l) => [...l, `*** present: ${handles.join(', ') || 'no one'}`]);
        break;
      case 'summon':
        onSendPost(cmd.content, true);
        break;
      case 'clear':
        onClear();
        setSystemLines([]);
        break;
      case 'post':
        onSendPost(cmd.content.trim());
        break;
    }
    return true;
  }

  const present = handles.length === 1 ? '1 present' : `${handles.length} present`;

  // #33ff33 on #050805 has contrast ~15:1 (WCAG AAA); amber #ffcc66 ~13:1.
  return (
    <section className="seance-terminal" aria-label="Terminal feed" onClick={() => inputRef.current?.focus()}>
      <div className="seance-terminal-bar" aria-hidden="true">
        <span>── {title ?? 'séance'} ──</span>
        <span>{present}</span>
      </div>
      <div ref={logRef} className="seance-terminal-log" role="log" aria-live="polite" aria-label="Terminal log">
        <p className="seance-terminal-system">{HELP_LINE}</p>
        {visible.map((post) => {
          const isMedium = post.author_type === 'medium';
          return (
            <p key={post.id} className={isMedium ? 'seance-terminal-medium' : undefined}>
              <span className="seance-terminal-time">[{formatClock(post.created_at)}]</span>{' '}
              <span className="seance-terminal-handle">
                {isMedium ? `✦${post.handle}✦` : `<${post.handle}>`}
              </span>{' '}
              {isMedium ? <TypewriterText id={post.id} text={post.content} createdAt={post.created_at} /> : post.content}
            </p>
          );
        })}
        {systemLines.map((line, i) => (
          <p key={`sys-${i}`} className="seance-terminal-system">
            {line}
          </p>
        ))}
        {mediumChanneling && (
          <p className="seance-terminal-medium" role="status" aria-label="Medium is channeling">
            *** {mediumPersona ?? 'the medium'} stirs…
          </p>
        )}
      </div>
      <form
        className="seance-terminal-prompt"
        onSubmit={(e) => {
          e.preventDefault();
          const input = e.currentTarget.elements.namedItem('content') as HTMLInputElement;
          if (handleSubmit(input.value)) input.value = '';
        }}
      >
        <label htmlFor="terminal-input" className="sr-only">
          Terminal input
        </label>
        <span aria-hidden="true" className="seance-terminal-caret">
          &gt;
        </span>
        <input
          ref={inputRef}
          id="terminal-input"
          name="content"
          type="text"
          autoComplete="off"
          spellCheck={false}
          maxLength={1000}
          placeholder={locked ? lockedReason : 'type a fragment or /command'}
          disabled={locked}
        />
        <button type="submit" disabled={locked}>
          Send
        </button>
      </form>
    </section>
  );
}
