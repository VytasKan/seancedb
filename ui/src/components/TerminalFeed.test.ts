import { describe, it, expect } from 'vitest';
import { parseTerminalInput } from './TerminalFeed';

// Requirements: 3.4
describe('parseTerminalInput', () => {
  it('parses /nick with a name', () => {
    expect(parseTerminalInput('/nick ghost')).toEqual({ type: 'nick', name: 'ghost' });
  });

  it('parses /nick with no name as empty name', () => {
    expect(parseTerminalInput('/nick')).toEqual({ type: 'nick', name: '' });
    expect(parseTerminalInput('/nick   ')).toEqual({ type: 'nick', name: '' });
  });

  it('parses /who', () => {
    expect(parseTerminalInput('/who')).toEqual({ type: 'who' });
  });

  it('parses /summon with text', () => {
    expect(parseTerminalInput('/summon is anyone there?')).toEqual({
      type: 'summon',
      content: 'is anyone there?',
    });
  });

  it('parses /summon with no text as empty content', () => {
    expect(parseTerminalInput('/summon')).toEqual({ type: 'summon', content: '' });
  });

  it('parses /clear', () => {
    expect(parseTerminalInput('/clear')).toEqual({ type: 'clear' });
  });

  it('treats an unknown slash command as a post with the original input', () => {
    expect(parseTerminalInput('/dance now')).toEqual({ type: 'post', content: '/dance now' });
  });

  it('treats a command-name prefix (e.g. /nickname) as a post', () => {
    expect(parseTerminalInput('/nickname bob')).toEqual({ type: 'post', content: '/nickname bob' });
  });

  it('treats plain text as a post', () => {
    expect(parseTerminalInput('hello')).toEqual({ type: 'post', content: 'hello' });
  });
});
