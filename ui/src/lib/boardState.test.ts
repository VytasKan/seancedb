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
  it('reads as text', () => expect(seatsLabel(t('open', 2))).toBe('2 of 4 seats taken'));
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
