import type { Post } from '../lib/useBoardSocket';

export interface TerminalFeedProps {
  posts: Post[];
  handles: string[];
  mediumChanneling: boolean;
  mediumPersona: string | null;
  onSendPost: (content: string, summon?: boolean) => void;
  onNick: (name: string) => void;
  onClear: () => void;
}

/**
 * Phosphor-green BBS/IRC terminal feed with slash command support.
 * Full implementation in task 11 (including parseTerminalInput).
 */
export default function TerminalFeed({
  posts,
  handles: _handles,
  mediumChanneling,
  mediumPersona: _mediumPersona,
  onSendPost,
  onNick: _onNick,
  onClear: _onClear,
}: TerminalFeedProps) {
  return (
    <div aria-label="Terminal feed" style={{ fontFamily: 'monospace', color: '#33ff33' }}>
      <ul>
        {posts.map((post) => (
          <li key={post.id}>
            &lt;{post.handle}&gt; {post.content}
          </li>
        ))}
      </ul>
      {mediumChanneling && (
        <p aria-live="polite" aria-label="Medium is channeling">
          *** the medium stirs… ***
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const input = form.elements.namedItem('content') as HTMLInputElement;
          if (input.value.trim()) {
            onSendPost(input.value.trim());
            input.value = '';
          }
        }}
      >
        <label htmlFor="terminal-input" style={{ display: 'none' }}>
          Terminal input
        </label>
        <input id="terminal-input" name="content" type="text" autoComplete="off" aria-label="Terminal input" />
        <button type="submit">↵</button>
      </form>
    </div>
  );
}
