/**
 * Pure helpers for a table's lifecycle (spec 05-session-table, Requirement 6).
 */
export type BoardStatus = 'open' | 'in_progress' | 'closed';
export type DisplayState = 'Open' | 'In Progress' | 'Full' | 'Archived';

export interface TableFacts {
  status: BoardStatus;
  max_participants: number;
  participant_count: number;
}

/** closed -> Archived; else full -> Full; else in_progress -> In Progress; else Open. */
export function displayState(t: TableFacts): DisplayState {
  if (t.status === 'closed') return 'Archived';
  if (t.participant_count >= t.max_participants) return 'Full';
  if (t.status === 'in_progress') return 'In Progress';
  return 'Open';
}

/** Seat counts a legacy or partial API row may lack. Missing means the Host's seat of the default four. */
export const DEFAULT_SEATS = { participant_count: 1, max_participants: 4 } as const;

export function seatCounts(t: {
  participant_count?: number | null;
  max_participants?: number | null;
}): { participant_count: number; max_participants: number } {
  const ok = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0;
  return {
    participant_count: ok(t.participant_count) ? t.participant_count : DEFAULT_SEATS.participant_count,
    max_participants: ok(t.max_participants) && t.max_participants >= 1 ? t.max_participants : DEFAULT_SEATS.max_participants,
  };
}

/** e.g. "2 of 4 seats filled". Text, so state never depends on colour alone. */
export function seatsLabel(t: { participant_count?: number | null; max_participants?: number | null }): string {
  const { participant_count, max_participants } = seatCounts(t);
  return `${participant_count} of ${max_participants} seats filled`;
}

export interface ViewerRole {
  is_participant: boolean;
  is_creator: boolean;
}

/** Join Table: shown when the table is not closed, not full, and the viewer is not seated. */
export function canJoin(t: TableFacts, role: ViewerRole): boolean {
  return t.status !== 'closed' && t.participant_count < t.max_participants && !role.is_participant;
}

/** Snuff Candle: creator only, and only while the table is not closed. */
export function canSnuff(t: Pick<TableFacts, 'status'>, role: ViewerRole): boolean {
  return role.is_creator && t.status !== 'closed';
}

/** Why the composer is disabled, or null when the viewer may post. */
export function composerLock(t: Pick<TableFacts, 'status'>, role: ViewerRole): string | null {
  if (t.status === 'closed') return 'The candle is out. This séance is over.';
  if (!role.is_participant) return 'Join the table to take part.';
  return null;
}
