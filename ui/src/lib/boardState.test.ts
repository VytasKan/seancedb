import { describe, it, expect } from 'vitest';
import { displayState, canJoin, canSnuff, composerLock, seatsLabel, type TableFacts } from './boardState';

const t = (status: TableFacts['status'], n: number, max = 4): TableFacts => ({
  status, participant_count: n, max_participants: max,
});
const guest = { is_participant: false, is_creator: false };
const seated = { is_participant: true, is_creator: false };
const creator = { is_participant: true, is_creator: true };

describe('displayState', () => {
  it.each([
    [t('open', 0), 'Open'],
    [t('in_progress', 2), 'In Progress'],
    [t('in_progress', 4), 'Full'],
    [t('open', 4), 'Full'],
    [t('closed', 4), 'Archived'],
    [t('closed', 0), 'Archived'],
  ])('%j -> %s', (facts, label) => {
    expect(displayState(facts)).toBe(label);
  });
});

describe('seatsLabel', () => {
  it('reads as text', () => expect(seatsLabel(t('open', 2))).toBe('2 of 4 seats filled'));
});

describe('canJoin', () => {
  it('shows for an unseated viewer when seats remain, including In Progress', () => {
    expect(canJoin(t('open', 0), guest)).toBe(true);
    expect(canJoin(t('in_progress', 3), guest)).toBe(true);
  });
  it('hides when full, closed, or already seated', () => {
    expect(canJoin(t('in_progress', 4), guest)).toBe(false);
    expect(canJoin(t('closed', 1), guest)).toBe(false);
    expect(canJoin(t('in_progress', 1), seated)).toBe(false);
  });
});

describe('canSnuff', () => {
  it('is creator-only and not after close', () => {
    expect(canSnuff(t('in_progress', 1), creator)).toBe(true);
    expect(canSnuff(t('in_progress', 1), seated)).toBe(false);
    expect(canSnuff(t('closed', 1), creator)).toBe(false);
  });
});

describe('composerLock', () => {
  it('locks closed tables and unseated viewers, otherwise opens', () => {
    expect(composerLock(t('closed', 1), creator)).toMatch(/candle is out/);
    expect(composerLock(t('open', 0), guest)).toMatch(/Join the table/);
    expect(composerLock(t('in_progress', 1), seated)).toBeNull();
  });
});

describe('seatsLabel defaults (spec 06 Req 7.2)', () => {
  it('reads "N of M seats filled"', async () => {
    const { seatsLabel } = await import('./boardState');
    expect(seatsLabel({ participant_count: 2, max_participants: 4 })).toBe('2 of 4 seats filled');
  });
  it('falls back to 1 of 4 when counts are missing or invalid, never "undefined"', async () => {
    const { seatsLabel } = await import('./boardState');
    for (const t of [{}, { participant_count: undefined, max_participants: undefined }, { participant_count: NaN, max_participants: 0 }, { participant_count: null, max_participants: null }]) {
      expect(seatsLabel(t)).toBe('1 of 4 seats filled');
    }
    expect(seatsLabel({ participant_count: 3 })).toBe('3 of 4 seats filled');
  });
});
