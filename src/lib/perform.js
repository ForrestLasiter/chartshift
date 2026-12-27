// The arithmetic behind Perform mode, kept apart from the screen so it can be tested.

import { pageWords } from './pageWords.js';
import { sectionLabel } from './chordpro.js';

/**
 * The parts of a song to jump to: [{ page, label, y }], in playing order (down
 * each column, then the next). Named sections are used where a page has them,
 * otherwise headings such as "Chorus" are looked for in its words.
 */
export function songParts(pages) {
  const parts = [], seen = new Set();
  pages.forEach((page, n) => {
    let found = [];
    for (const section of page.sections || []) {
      const pieces = page.pieces.filter((p) => p.section === section.id);
      // A part that runs on to the next page is only listed where it starts.
      if (!pieces.length || seen.has(section.id)) continue;
      seen.add(section.id);
      found.push({ label: section.label, x: Math.min(...pieces.map((p) => p.x)), y: Math.min(...pieces.map((p) => p.y)) });
    }
    if (!page.sections?.length) {
      const rows = new Map();
      for (const word of pageWords(page)) rows.set(word.row, [...(rows.get(word.row) || []), word]);
      for (const row of rows.values()) {
        const label = row.length <= 6 && sectionLabel(row.map((w) => w.text).join(' '));
        if (label) found.push({ label, x: row[0].x, y: Math.min(...row.map((w) => w.y)) });
      }
    }
    const columns = [];
    for (const x of found.map((f) => f.x).sort((a, b) => a - b)) if (!columns.length || x - columns.at(-1) > page.w * 0.2) columns.push(x);
    const column = (f) => columns.findLastIndex((x) => f.x >= x);
    found = found.sort((a, b) => column(a) - column(b) || a.y - b.y);
    parts.push(...found.map(({ label, x, y }) => ({ page: n, label, x, y })));
  });
  return parts;
}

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

/**
 * How each song was last played on this PC: { name: { tempo, simple, capos: { G: 2 } } }.
 * A capo belongs to the key it was chosen in, as another key wants another fret.
 * `patch` is { tempo } | { simple } | { capo, key }. Returns the new record.
 */
export function rememberSetup(all, name, { capo, key, ...patch }) {
  const old = Object.hasOwn(all, name) ? all[name] : {};
  const next = { ...old, ...patch };
  if (key) {
    const { [key]: _, ...others } = old.capos || {};
    next.capos = capo ? { ...others, [key]: capo } : others;
  }
  if (!next.simple) delete next.simple;
  if (!next.capos || !Object.keys(next.capos).length) delete next.capos;
  const rest = Object.fromEntries(Object.entries(all).filter(([n]) => n !== name));
  return Object.keys(next).length ? { ...rest, [name]: next } : rest;
}

/** What was remembered for a song in a key, made safe: { tempo | null, simple, capo }. */
export function recallSetup(all, name, key) {
  const kept = (name && Object.hasOwn(all, name) && all[name]) || {};
  const capo = key && Number.isInteger(kept.capos?.[key]) && kept.capos[key] >= 1 && kept.capos[key] <= 9 ? kept.capos[key] : 0;
  return { tempo: Number.isFinite(kept.tempo) ? clampTempo(kept.tempo) : null, simple: kept.simple === true, capo };
}

/** The part of a page worth showing when margins are trimmed: its content and a little air. */
export function trimmed(page, bounds, air = 14) {
  if (!bounds) return { x: 0, y: 0, w: page.w, h: page.h };
  const x = Math.max(0, bounds.x - air), y = Math.max(0, bounds.y - air);
  return { x, y, w: Math.min(page.w, bounds.x + bounds.w + air) - x, h: Math.min(page.h, bounds.y + bounds.h + air) - y };
}
