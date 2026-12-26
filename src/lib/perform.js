// The arithmetic behind Perform mode, kept apart from the screen so it can be tested.

/** Every page of every song, in order: [{ song, page }]. */
export const flatten = (counts) => counts.flatMap((n, song) => Array.from({ length: n }, (_, page) => ({ song, page })));

/** Beats in a bar, from a time signature ("6/8" is felt in two). */
export function beatsPerBar(time) {
  const m = /^(\d+)\/(\d+)$/.exec(time || '');
  if (!m) return 4;
  const top = Number(m[1]);
  return Number(m[2]) === 8 && top % 3 === 0 && top > 3 ? top / 3 : Math.max(1, Math.min(12, top));
}

export const clampTempo = (n) => Math.max(30, Math.min(300, Math.round(Number(n) || 90)));

/** Tempo from the times (ms) of the last taps, or null until there are enough. A pause starts over. */
export function tempoFromTaps(taps) {
  const recent = [];
  for (let i = taps.length - 1; i >= 0; i--) {
    if (recent.length && recent[0] - taps[i] > 2000) break;
    recent.unshift(taps[i]);
  }
  const used = recent.slice(-8);
  if (used.length < 3) return null;
  return clampTempo(60000 / ((used[used.length - 1] - used[0]) / (used.length - 1)));
}

/** Autoscroll speed (1 to 10) in pixels a second. */
export const scrollSpeed = (level) => 6 * 1.36 ** (level - 1);

/** The part of a page worth showing when margins are trimmed: its content and a little air. */
export function trimmed(page, bounds, air = 14) {
  if (!bounds) return { x: 0, y: 0, w: page.w, h: page.h };
  const x = Math.max(0, bounds.x - air), y = Math.max(0, bounds.y - air);
  return { x, y, w: Math.min(page.w, bounds.x + bounds.w + air) - x, h: Math.min(page.h, bounds.y + bounds.h + air) - y };
}
