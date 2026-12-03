import type { Board, Post } from '../db/schema.js';
import { triggerMedium } from './orchestrator.js';

/**
 * Starts the Medium's opening post for a table when its first participant joins (spec 05-session-table).
 *
 * A Kiro Crew agent run can outlast the gateway's 30 s response bound, so the
 * opening post is not awaited here: it is produced in the background by the
 * orchestrator (which sees an empty board and begins the séance) and reaches
 * the board through the live event stream. The join response therefore does not wait for it (03-ai-medium Amendment A).
 */
export async function generateOpeningPost(board: Board): Promise<Post | null> {
  triggerMedium(board.id, {
    id: `opening-${board.id}`,
    board_id: board.id,
    author_type: 'human',
    handle: '',
    content: '',
    created_at: Date.now(),
    summon: true,
  });
  return null;
}
