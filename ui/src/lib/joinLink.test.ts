import { describe, it, expect } from 'vitest';
import { codeFromHash, joinLink } from './api';

describe('join links', () => {
  it('round-trips a code through a share link hash', () => {
    const link = joinLink('LANTERN-4271', 'https://host.example/app?x=1#old');
    expect(link).toBe('https://host.example/app?x=1#/join/LANTERN-4271');
    expect(codeFromHash(new URL(link).hash)).toBe('LANTERN-4271');
  });
  it('ignores other hashes and malformed escapes', () => {
    expect(codeFromHash('')).toBeNull();
    expect(codeFromHash('#/board/x')).toBeNull();
    expect(codeFromHash('#/join/%E0%A4%A')).toBeNull();
  });
});
