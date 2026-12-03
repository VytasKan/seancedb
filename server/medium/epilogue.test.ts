import { describe, it, expect, vi, beforeEach } from 'vitest';
import Database from 'better-sqlite3';

vi.mock('../realtime/broadcast.js', () => ({
  broadcastToBoard: vi.fn(),
  broadcastMediumChanneling: vi.fn(),
}));
vi.mock('./agent.js', () => ({ callAgent: vi.fn() }));
import { callAgent } from './agent.js';
import { initSchema, insertBoard, closeBoard } from '../db/schema.js';
import { configureMedium, runEpilogue, runMedium, __resetMediumStateForTests } from './orchestrator.js';
import { assembleEpiloguePrompt } from './prompt.js';

function setup() {
  const db = new Database(':memory:');
  initSchema(db);
  const board = insertBoard(db, {
    id: 'b1', slug: 's', title: 'T', theme_prompt: 't', medium_persona: 'The Keeper',
    created_by: 'c', created_at: 1, last_activity_at: 1,
  });
  configureMedium(db);
  return { db, board };
}
const posts = (db: Database.Database) =>
  db.prepare('SELECT author_type, content FROM posts ORDER BY created_at, rowid').all();

beforeEach(() => {
  __resetMediumStateForTests();
  vi.mocked(callAgent).mockReset();
});

describe('epilogue', () => {
  it('posts a medium epilogue on a closed board', async () => {
    const { db } = setup();
    closeBoard(db, 'b1', 5);
    vi.mocked(callAgent).mockResolvedValue('The candle gutters. Farewell.');
    await runEpilogue('b1');
    expect(posts(db)).toEqual([{ author_type: 'medium', content: 'The candle gutters. Farewell.' }]);
  });

  it('posts nothing, and does not throw, when the agent fails', async () => {
    const { db } = setup();
    closeBoard(db, 'b1', 5);
    vi.mocked(callAgent).mockRejectedValue(new Error('down'));
    await expect(runEpilogue('b1')).resolves.toBeUndefined();
    expect(posts(db)).toEqual([]);
  });

  it('regular Medium runs are silent on a closed board', async () => {
    const { db } = setup();
    closeBoard(db, 'b1', 5);
    await runMedium('b1', { id: 'x', board_id: 'b1', author_type: 'human', handle: 'h', content: 'hi', created_at: 9, summon: true });
    expect(callAgent).not.toHaveBeenCalled();
  });

  it('drops an in-flight regular reply that finishes after close, so the epilogue is last', async () => {
    const { db } = setup();
    let release!: (v: string) => void;
    vi.mocked(callAgent).mockImplementationOnce(() => new Promise<string>((r) => (release = r)));
    const regular = runMedium('b1', { id: 'x', board_id: 'b1', author_type: 'human', handle: 'h', content: 'hi', created_at: 9, summon: true });
    await new Promise((r) => setTimeout(r, 10));
    closeBoard(db, 'b1', 10);
    vi.mocked(callAgent).mockResolvedValueOnce('The end.');
    const epilogue = runEpilogue('b1');
    release('late reply');
    await Promise.all([regular, epilogue]);
    expect(posts(db)).toEqual([{ author_type: 'medium', content: 'The end.' }]);
  });

  it('keeps the in-character rules in the epilogue prompt', () => {
    const { board } = setup();
    const { system } = assembleEpiloguePrompt(board, []);
    expect(system).toContain('Never refer to yourself as an AI');
    expect(system).toContain('epilogue');
  });
});
