// Tracks which medium posts have already played their arrival animation, so
// toggling between Candlelit and Terminal (which remounts the feed) never
// replays them. Module-level on purpose: it must outlive the feed components.
const revealed = new Set<string>();

/** A post only animates if it is new to this session and recent (not loaded history). */
const FRESH_MS = 30_000;

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

/** Call once per mount (e.g. in a useState initializer). */
export function shouldAnimatePost(id: string, createdAt: number): boolean {
  return !revealed.has(id) && Date.now() - createdAt < FRESH_MS && !prefersReducedMotion();
}

export function markPostRevealed(id: string): void {
  revealed.add(id);
}
