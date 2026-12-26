// Quick edits right on the page: double-click a chord or a word to change it,
// or put a new chord where the pointer is. `state.quick` describes the little
// box that is open:
//   { kind: 'chord' | 'word' | 'new', pageIndex, key, text, rect, same }
import { boundsOf } from '../lib/render.js';
import { FONTS, baselineOffset, fontCss, measureText } from '../lib/text.js';
import { isChord } from '../lib/chords.js';
import { pageTextStyle } from './paste.js';

const FAMILY = {
  mono: FONTS.find((f) => f.label.startsWith('Courier')).css,
  serif: FONTS.find((f) => f.label.startsWith('Times')).css,
  sans: FONTS[0].css,
};

const median = (list) => list.slice().sort((a, b) => a - b)[Math.floor(list.length / 2)];

let ctx = null;
// Ink above and below the baseline of some text, per point of font size.
function inkOf(style, text) {
  if (!ctx) ctx = document.createElement('canvas').getContext('2d');
  ctx.font = fontCss({ ...style, size: 100 });
  ctx.textBaseline = 'alphabetic';
  const m = ctx.measureText(text);
  return { up: m.actualBoundingBoxAscent / 100, down: m.actualBoundingBoxDescent / 100 };
}

/**
 * The font size and baseline a word was printed at, judged from the height of
 * its letters: each letter alone when they came apart cleanly, else the word.
 */
export function fitWord(style, pieces, text) {
  const letters = [...text];
  const sorted = pieces.slice().sort((a, b) => a.x - b.x);
  const parts = letters.length === sorted.length
    ? sorted.map((p, i) => ({ box: p, ch: letters[i] })).filter(({ ch }) => /[\p{L}\p{N}]/u.test(ch))
    : [];
  if (!parts.length) parts.push({ box: boundsOf(sorted), ch: text });
  const fits = parts.map(({ box, ch }) => {
    const ink = inkOf(style, ch);
    const size = Math.max(1, box.h - 0.35) / Math.max(0.05, ink.up + ink.down);
    return { size, base: box.y + 0.15 + ink.up * size };
  });
  return { size: Math.max(4, Math.round(median(fits.map((f) => f.size)) * 10) / 10), base: median(fits.map((f) => f.base)) };
}

// How much ink some text lays down, per square point of font size.
const inkCache = new Map();
function inkArea(style, text) {
  const key = `${style.bold}|${style.font}|${text}`;
  if (inkCache.has(key)) return inkCache.get(key);
  const size = 40, pen = document.createElement('canvas');
  pen.height = size * 2;
  let c = pen.getContext('2d');
  c.font = fontCss({ ...style, size });
  pen.width = Math.ceil(c.measureText(text).width) + size;
  c = pen.getContext('2d', { willReadFrequently: true });
  c.font = fontCss({ ...style, size });
  c.textBaseline = 'alphabetic';
  c.fillText(text, size / 2, size * 1.4);
  const { data } = c.getImageData(0, 0, pen.width, pen.height);
  let sum = 0;
  for (let i = 3; i < data.length; i += 4) sum += data[i];
  const area = sum / 255 / (size * size);
  inkCache.set(key, area);
  return area;
}

/** The ink in a word's pictures, in square points. */
function printedInk(atlases, pieces) {
  let total = 0;
  for (const p of pieces) {
    const { data } = atlases[p.atlas].getContext('2d').getImageData(p.sx, p.sy, p.sw, p.sh);
    let sum = 0, peak = 1;
    for (let i = 3; i < data.length; i += 4) { sum += data[i]; if (data[i] > peak) peak = data[i]; }
    total += (sum / peak) * ((p.w * p.h) / (p.sw * p.sh));
  }
  return total;
}

/**
 * The font a printed word looks most like: the one that comes out as wide and
 * as heavy as the print. The page's own font is favoured when it is close.
 */
function matchFont(ed, page, pieces, text) {
  const pageFont = pageTextStyle({ ...page, pieces: page.pieces.filter((p) => p.kind === 'clip') }).words.font;
  const ink = printedInk(ed.atlases, pieces);
  const box = boundsOf(pieces);
  let best = null;
  for (const font of Object.values(FAMILY)) {
    for (const bold of [false, true]) {
      const style = { font, bold, italic: false };
      const { size } = fitWord(style, pieces, text);
      const wide = measureText({ ...style, size, text }).w;
      const heavy = inkArea(style, text) * size * size;
      const score = Math.abs(Math.log(wide / box.w)) + 0.35 * Math.abs(Math.log(heavy / ink)) + (font === pageFont ? 0 : 0.06);
      if (!best || score < best.score) best = { ...style, score };
    }
  }
  const { score, ...style } = best;
  return style;
}

/**
 * When a word gets longer or shorter, what follows it on the line moves along,
 * and so do the chords over the words that moved. Returns the ids to shift.
 * A wide gap (another column, a page number) ends the line.
 */
export function followers(pieces, box, size, skip) {
  const free = pieces.filter((p) => !skip.has(p.id) && !p.frame && p.kind !== 'ink' && p.kind !== 'diagram');
  const middle = box.y + box.h / 2;
  const onLine = free
    .filter((p) => p.x >= box.x + box.w - size * 0.2 && p.h < size * 2.2 && Math.abs(p.y + p.h / 2 - middle) < size * 0.6)
    .sort((a, b) => a.x - b.x);
  const ids = new Set();
  let right = box.x + box.w;
  const start = right;
  for (const p of onLine) {
    if (p.x - right > size * 3) break;
    ids.add(p.id);
    right = Math.max(right, p.x + p.w);
  }
  if (!ids.size) return ids;
  for (const p of free) {
    if (ids.has(p.id) || !p.chord) continue;
    const above = middle - (p.y + p.h / 2);
    if (above > size * 0.6 && above < size * 2.2 && p.x >= start - size * 0.2 && p.x <= right) ids.add(p.id);
  }
  return ids;
}

export function installQuick(ed) {
  const state = () => ed.getState();
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  /** The chord (as listed by chordList) that a piece belongs to, or null. */
  ed.chordAt = (pageIndex, piece) => (piece?.chord && piece.kind !== 'diagram'
    ? ed.chordList().find((c) => c.pageIndex === pageIndex && c.ids.includes(piece.id)) || null : null);

  /** The recognised word a letter belongs to, or null (a drawing, or unread). */
  ed.wordAt = (pageIndex, piece) => {
    if (piece?.kind !== 'clip' || !piece.t || piece.chord) return null;
    const pieces = state().pages[pageIndex].pieces.filter((p) => p.kind === 'clip' && p.tok === piece.tok);
    return { pageIndex, key: `t${piece.tok}`, ids: pieces.map((p) => p.id), text: piece.t, pieces };
  };

  /** Opens the box that fits what was double-clicked. False when there is nothing to change there. */
  ed.beginQuick = (pageIndex, piece) => {
    const chord = ed.chordAt(pageIndex, piece);
    const entry = chord || ed.wordAt(pageIndex, piece);
    if (!entry) return false;
    const same = chord ? ed.chordList().filter((c) => c.text === chord.text).length : 1;
    ed.set({
      quick: { kind: chord ? 'chord' : 'word', pageIndex, key: entry.key, text: entry.text, rect: boundsOf(entry.pieces), same },
      selection: new Set(entry.ids), activePage: pageIndex, editing: null,
      status: chord ? `Changing the chord ${entry.text}.` : `Changing the word “${entry.text}”.`,
    });
    return true;
  };

  /** Opens the box for a new chord at a point on the page. */
  ed.beginNewChord = (pageIndex, x, y) => {
    ed.set({
      quick: { kind: 'new', pageIndex, key: null, text: '', rect: { x, y: y - 6, w: 1, h: 12 }, same: 1 },
      selection: new Set(), activePage: pageIndex, editing: null, status: 'Type the chord to add.',
    });
  };

  ed.endQuick = () => { if (state().quick) ed.set({ quick: null }); };

  // How a new chord should look: like the chord nearest to it.
  const chordStyleNear = (pageIndex, x, y) => {
    const all = ed.chordList();
    const here = all.filter((c) => c.pageIndex === pageIndex);
    const near = (here.length ? here : all).slice()
      .sort((a, b) => Math.hypot(a.x - x, (a.y - y) * 3) - Math.hypot(b.x - x, (b.y - y) * 3))[0];
    if (!near) return { ...state().textStyle, bold: true, row: null };
    const like = near.pieces[0].kind === 'text' ? near.pieces[0] : ed.retypeChord(near, near.text);
    const { font, size, bold, italic, color } = like;
    return { font, size, bold, italic, color, row: here.length ? { y: like.y, h: like.h } : null };
  };

  /** Applies what was typed. `all` changes every chord of the same name. Returns an error message, or ''. */
  ed.applyQuick = (value, { all = false } = {}) => {
    const quick = state().quick;
    if (!quick) return '';
    const text = value.trim();
    if (quick.kind === 'word') {
      ed.set({ quick: null });
      if (!text || text === quick.text) return '';
      return ed.retypeWord(quick.pageIndex, quick.key, text);
    }
    if (!text) return 'Type a chord first.';
    if (!isChord(text)) return `“${text}” is not a chord name. Try something like G, Em7 or D/F#.`;
    if (quick.kind === 'new') {
      const { x, y, h } = quick.rect;
      const { row, ...style } = chordStyleNear(quick.pageIndex, x, y);
      const piece = { id: ed.ids.piece++, kind: 'text', chord: true, text, ...style, x, y: 0 };
      Object.assign(piece, measureText(piece));
      piece.y = y + h / 2 - piece.h / 2;
      // Line up with the chords beside it when it was put roughly on their row.
      if (row && Math.abs(row.y - piece.y) < piece.h * 0.7) piece.y = row.y;
      const pages = state().pages.map((page, i) => (i === quick.pageIndex ? { ...page, pieces: [...page.pieces, piece] } : page));
      ed.commit(pages, { quick: null, selection: new Set([piece.id]), status: `Added the chord ${text}.` });
      return '';
    }
    ed.set({ quick: null });
    if (text === quick.text) return '';
    const list = ed.chordList().filter((c) => (all ? c.text === quick.text : c.key === quick.key));
    ed.changeChords(new Map(list.map((c) => [c.key, text])));
    ed.set({ status: all && list.length > 1 ? `Changed ${plural(list.length, 'chord')} from ${quick.text} to ${text}.` : `Changed ${quick.text} to ${text}.` });
    return '';
  };

  /** Takes the chord in the open box off the page. */
  ed.removeQuick = () => {
    const quick = state().quick;
    if (!quick || quick.kind === 'new') return;
    const entry = ed.chordList().find((c) => c.key === quick.key);
    ed.set({ quick: null });
    if (entry) ed.deleteIds(new Set(entry.ids), `Removed the chord ${quick.text}.`);
  };

  // Replaces a printed word with typed text in a matching font, on the same baseline.
  ed.retypeWord = (pageIndex, key, text) => {
    const result = ed.retyped(state().pages, pageIndex, key, text);
    if (!result) return 'That word is no longer on the page.';
    ed.commit(result.pages, { selection: new Set([result.piece.id]), status: `Changed “${result.was}” to “${text}”.` });
    return '';
  };

  // The pages with one word retyped: { pages, piece, was }, or null when it is not there.
  ed.retyped = (from, pageIndex, key, text) => {
    const page = from[pageIndex];
    const first = page.pieces.find((p) => p.kind === 'clip' && `t${p.tok}` === key);
    if (!first) return null;
    const parts = page.pieces.filter((p) => p.kind === 'clip' && p.tok === first.tok);
    const entry = { pieces: parts, ids: parts.map((p) => p.id), text: first.t };
    const style = first.ff ? { font: FAMILY[first.ff], bold: !!first.bold, italic: false } : matchFont(ed, page, entry.pieces, entry.text);
    const { size, base } = fitWord(style, entry.pieces, entry.text);
    const piece = {
      id: ed.ids.piece++, kind: 'text', text, ...style, size, color: ed.inkColorOf(first),
      x: boundsOf(entry.pieces).x, y: base - baselineOffset({ ...style, size }),
    };
    if (first.section != null) piece.section = first.section;
    Object.assign(piece, measureText(piece));
    const drop = new Set(entry.ids);
    const box = boundsOf(entry.pieces);
    // Compared like with like: the old word as this font sets it.
    const by = piece.w - measureText({ ...style, size, text: entry.text }).w;
    const moving = Math.abs(by) > 0.2 ? followers(page.pieces, box, size, drop) : new Set();
    const pages = from.map((pg, i) => (i === pageIndex
      ? { ...pg, pieces: [...pg.pieces.filter((p) => !drop.has(p.id)).map((p) => (moving.has(p.id) ? { ...p, x: p.x + by } : p)), piece] } : pg));
    return { pages, piece, was: entry.text };
  };
}
