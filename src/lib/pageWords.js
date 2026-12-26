// The words on a page, whichever way they got there (print that was read, or
// text boxes), with where each one is. Used for finding text in a song and
// for the hidden text in saved PDFs.

/** [{ key, kind, text, x, y, w, h, ids, chord }], in reading order, plus `row`. */
export function pageWords(page) {
  const words = [], byToken = new Map();
  for (const p of page.pieces) {
    if (p.kind === 'clip') {
      if (!p.t || p.tok == null) continue;
      let word = byToken.get(p.tok);
      if (!word) {
        const chord = typeof p.chord === 'string';
        word = { key: `t${p.tok}`, kind: 'clip', text: chord && p.chord !== '?' ? p.chord : p.t, chord, x0: p.x, y0: p.y, x1: p.x + p.w, y1: p.y + p.h, ids: [] };
        byToken.set(p.tok, word);
        words.push(word);
      }
      word.x0 = Math.min(word.x0, p.x); word.y0 = Math.min(word.y0, p.y);
      word.x1 = Math.max(word.x1, p.x + p.w); word.y1 = Math.max(word.y1, p.y + p.h);
      word.ids.push(p.id);
    } else if (p.kind === 'text' && p.text.trim()) {
      const lines = p.text.split('\n'), h = p.h / lines.length;
      const longest = Math.max(...lines.map((l) => l.length));
      lines.forEach((line, i) => {
        // A word's place within the box, by its share of the letters.
        for (const m of line.matchAll(/\S+/g)) {
          const x0 = p.x + (p.w * m.index) / longest;
          words.push({ key: `p${p.id}`, kind: 'text', text: m[0], chord: !!p.chord, x0, y0: p.y + i * h, x1: x0 + (p.w * m[0].length) / longest, y1: p.y + (i + 1) * h, ids: [p.id] });
        }
      });
    }
  }
  return inRows(words.map(({ x0, y0, x1, y1, ...w }) => ({ ...w, x: x0, y: y0, w: x1 - x0, h: y1 - y0 })));
}

// Rows from the top down, each from left to right. A wide gap (another
// column) starts a new row, so a phrase never runs across columns.
function inRows(words) {
  const middle = (w) => w.y + w.h / 2;
  const rows = [];
  for (const word of words.slice().sort((a, b) => middle(a) - middle(b))) {
    const row = rows.find((r) => Math.abs(r.middle - middle(word)) < 0.45 * Math.max(6, Math.min(r.h, word.h)));
    if (row) { row.words.push(word); row.h = Math.max(row.h, word.h); } else rows.push({ middle: middle(word), h: word.h, words: [word] });
  }
  const out = [];
  let n = 0;
  for (const row of rows) {
    row.words.sort((a, b) => a.x - b.x);
    row.words.forEach((word, i) => {
      const before = row.words[i - 1];
      if (i === 0 || (!word.chord && word.x - (before.x + before.w) > 4 * row.h)) n++;
      out.push({ ...word, row: n });
    });
  }
  return out;
}

const fold = (text) => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’‘]/g, "'").replace(/[“”]/g, '"');

/**
 * Where some text is on the pages: [{ pageIndex, words, ids, x, y, w, h }].
 * Capitals and accents do not matter; a phrase may run over several words.
 */
export function findOnPages(pages, query) {
  const wanted = fold(query).trim().replace(/\s+/g, ' ');
  if (!wanted) return [];
  const found = [];
  pages.forEach((page, pageIndex) => {
    const rows = new Map();
    for (const word of pageWords(page)) (rows.get(word.row) || rows.set(word.row, []).get(word.row)).push(word);
    for (const row of rows.values()) {
      let text = '';
      const spans = row.map((word) => { const from = text.length; text += fold(word.text); const span = { word, from, to: text.length }; text += ' '; return span; });
      for (let at = text.indexOf(wanted); at >= 0; at = text.indexOf(wanted, at + wanted.length)) {
        const words = spans.filter((s) => s.to > at && s.from < at + wanted.length).map((s) => s.word);
        const x = Math.min(...words.map((w) => w.x)), y = Math.min(...words.map((w) => w.y));
        found.push({
          pageIndex, words, ids: [...new Set(words.flatMap((w) => w.ids))], x, y,
          w: Math.max(...words.map((w) => w.x + w.w)) - x, h: Math.max(...words.map((w) => w.y + w.h)) - y,
        });
      }
    }
  });
  return found;
}

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Replaces text inside one word or line, whatever its capitals. */
export const replaceIn = (text, query, to) => text.replace(new RegExp(escape(query.trim()), 'gi'), () => to);

/**
 * Replaces words in a typed song. Chords in the middle of what is replaced
 * ("a[D]way") are kept, in front of the new words. Returns { text, count }.
 */
export function replaceInSong(text, query, to) {
  const wanted = query.trim();
  if (!wanted) return { text, count: 0 };
  const pattern = [...wanted].map((c) => (/\s/.test(c) ? '\\s' : escape(c))).join('((?:\\[[^\\]\\n]*\\])*)');
  let count = 0;
  // Chords are matched first, so that nothing inside the brackets is changed.
  const out = text.replace(new RegExp(`(?<chord>\\[[^\\]\\n]*\\])|${pattern}`, 'gi'), (whole, ...rest) => {
    const groups = rest[rest.length - 1];
    if (groups.chord) return whole;
    count++;
    return rest.slice(1, [...wanted].length).filter(Boolean).join('') + to;
  });
  return { text: out, count };
}
