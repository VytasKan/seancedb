// Unit tests for server/medium/prompt.ts
// Requirements: 2.1, 2.2
import { describe, it, expect } from 'vitest';
import { assemblePrompt, MEDIUM_RULES } from './prompt.js';
import type { Board, Post } from '../db/schema.js';

const board: Board = {
  id: 'b1',
  slug: 'hollow-manor',
  title: 'The Hollow Manor',
  theme_prompt: 'A drowned house that remembers its tenants',
  medium_persona: 'Madame Veil',
  created_by: 'ada',
  created_at: 1,
  last_activity_at: 1,
};

function post(i: number): Post {
  return {
    id: `p${i}`,
    board_id: 'b1',
    author_type: 'human',
    handle: `user${i}`,
    content: `line ${i}`,
    created_at: i,
  };
}

describe('assemblePrompt', () => {
  it('includes MEDIUM_RULES verbatim in the system message', () => {
    const { system } = assemblePrompt(board, [post(1)]);
    expect(system.startsWith(MEDIUM_RULES)).toBe(true);
  });

  it('includes persona, theme and title in the system message', () => {
    const { system } = assemblePrompt(board, []);
    expect(system).toContain('You are channeling the spirit of: Madame Veil');
    expect(system).toContain('Board theme: A drowned house that remembers its tenants');
    expect(system).toContain('Board title: The Hollow Manor');
    expect(system).toContain('2–4 sentences, maximum 600 characters');
  });

  it('caps context at the 12 most recent posts', () => {
    const posts = Array.from({ length: 20 }, (_, i) => post(i + 1));
    const { user } = assemblePrompt(board, posts);
    const lines = user.split('\n').filter((l) => l.startsWith('['));
    expect(lines).toHaveLength(12);
    expect(lines[0]).toBe('[user9]: line 9');
    expect(lines[11]).toBe('[user20]: line 20');
  });

  it('orders posts oldest-first even when given newest-first', () => {
    const posts = [post(3), post(2), post(1)];
    const { user } = assemblePrompt(board, posts);
    const lines = user.split('\n').filter((l) => l.startsWith('['));
    expect(lines).toEqual(['[user1]: line 1', '[user2]: line 2', '[user3]: line 3']);
  });

  it('uses the opening message when there are no posts', () => {
    const { user } = assemblePrompt(board, []);
    expect(user).toBe('This board is newly opened. Begin the séance.');
  });
});
