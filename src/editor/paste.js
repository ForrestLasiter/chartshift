// Pasting text onto a chart's page (a song copied from a website, a few lines
// typed elsewhere). The text takes the look of the page it lands on: the same
// size and font as the words already there, not bold, with chords set like
// the page's chords. Chords written above the words stay above them, each
// one a chord the page can transpose.
import { boundsOf } from '../lib/render.js';
import { DEFAULT_TEXT_STYLE, LINE_HEIGHT, measureText, sizeForCapHeight } from '../lib/text.js';
import { isChord } from '../lib/chords.js';
import { headingOf } from '../lib/chordpro.js';
import { cleanPasted, isChordRow } from '../lib/pasteText.js';

const median = (values) => { const s = values.slice().sort((a, b) => a - b); return s.length ? s[s.length >> 1] : null; };
const FONTS_BY_KIND = { mono: '"Courier New", Courier, monospace', serif: '"Times New Roman", Times, serif', sans: 'Arial, Helvetica, sans-serif' };

/** The look of a page's words and chords: { words: style, chords: style }. */
export function pageTextStyle(page) {
  const words = { ...DEFAULT_TEXT_STYLE, bold: false, italic: false };
  const chords = { ...words, bold: true };
  const typed = page.pieces.filter((p) => p.kind === 'text' && !p.chord && p.text.trim());
  const typedChords = page.pieces.filter((p) => p.kind === 'text' && p.chord);
  if (typed.length) {
    words.size = median(typed.map((p) => p.size));
    const fonts = new Map();
    for (const p of typed) fonts.set(p.font, (fonts.get(p.font) || 0) + 1);
    words.font = [...fonts].sort((a, b) => b[1] - a[1])[0][0];
    words.color = median(typed.map((p) => p.color)) || words.color;
  } else {
    // A scanned or PDF page: the words' size from the height of their letters
    // (the tallest letters of each word, which are capitals or ascenders).
    const tallest = new Map(), spans = new Map();
    for (const p of page.pieces) {
      if (p.kind !== 'clip' || !p.t || p.chord || p.frame) continue;
      tallest.set(p.tok, Math.max(tallest.get(p.tok) || 0, p.h));
      const span = spans.get(p.tok) || { x0: Infinity, x1: -Infinity, letters: p.t.length };
      span.x0 = Math.min(span.x0, p.x); span.x1 = Math.max(span.x1, p.x + p.w);
      spans.set(p.tok, span);
    }
    // Words whose width is always the same per letter ("ill" as wide as
    // "mow") are in a typewriter font, as charts with lined-up chords often are.
    // Judged on the body text only (a title in another font is left out).
    const body = median([...tallest.values()]);
    const perLetter = [...spans].filter(([tok, s]) => s.letters >= 3 && Math.abs(tallest.get(tok) - body) < 0.25 * body)
      .map(([, s]) => (s.x1 - s.x0) / (s.letters - 0.35));
    if (perLetter.length >= 6) {
      // Most words within a tenth of the same width per letter.
      const typical = median(perLetter);
      const alike = perLetter.filter((w) => Math.abs(w - typical) < 0.1 * typical).length;
      if (alike >= 0.75 * perLetter.length) words.font = FONTS_BY_KIND.mono;
    }
    const cap = median([...tallest.values()]);
    if (cap) words.size = Math.max(6, Math.round(sizeForCapHeight(words, cap) * 2) / 2);
  }
  chords.font = words.font;
  chords.size = words.size;
  if (typedChords.length) {
    chords.size = median(typedChords.map((p) => p.size));
    chords.bold = typedChords.filter((p) => p.bold).length * 2 >= typedChords.length;
    chords.color = typedChords[0].color;
    chords.font = typedChords[0].font;
  } else {
    const clipChords = page.pieces.filter((p) => p.kind === 'clip' && p.chord);
    if (clipChords.length) chords.bold = clipChords.some((p) => p.bold);
  }
  return { words, chords };
}

/**
 * Text boxes for pasted text placed from (x, y) down: one box per line of
 * words, and each chord its own box over the word it was written above.
 * `next()` gives fresh piece ids. Returns the pieces.
 */
export function piecesForPastedText(text, { words, chords }, x, y, next) {
  const lines = cleanPasted(text).split('\n');
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  const pieces = [];
  // The width of text in a style (nothing at all for no text).
  const width = (str, style) => (str ? measureText({ ...style, text: str }).w : 0);
  const box = (str, at, top, style, extra = {}) => {
    const piece = { id: next(), kind: 'text', x: at, y: top, text: str, ...style, ...extra };
    Object.assign(piece, measureText(piece));
    pieces.push(piece);
    return piece;
  };
  const step = words.size * LINE_HEIGHT;
  const space = width(' ', words) || words.size * 0.3;
  let top = y;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) { top += step * 0.6; continue; }
    if (isChordRow(line)) {
      // The chords go over the words below, at the same letter they stood over.
      const under = lines[i + 1] && lines[i + 1].trim() && !isChordRow(lines[i + 1]) && !headingOf(lines[i + 1]) ? lines[i + 1] : null;
      const re = /\S+/g;
      let m, minX = x;
      while ((m = re.exec(line))) {
        const name = m[0];
        let at = under ? x + width(under.slice(0, m.index).padEnd(m.index), words) : x + m.index * space;
        at = Math.max(at, minX);
        const piece = box(name, at, top, chords, isChord(name) ? { chord: true } : {});
        minX = piece.x + piece.w + space;
      }
      top += chords.size * LINE_HEIGHT;
      if (under) { box(under.replace(/^\s+/, ''), x + width(under.match(/^\s*/)[0], words), top, words); top += step; i++; }
      continue;
    }
    const heading = headingOf(line);
    box(line.replace(/^\s+/, ''), x, top, heading ? { ...words, bold: true } : words);
    top += step;
  }
  return pieces;
}

export function installPaste(ed) {
  const state = () => ed.getState();

  /** Puts pasted text on the current page, below what is already there. */
  ed.pasteTextOnPage = (text) => {
    const st = state();
    const pageIndex = st.activePage;
    const page = st.pages?.[pageIndex];
    if (!page || !text.trim()) return 0;
    const style = pageTextStyle(page);
    const content = boundsOf(page.pieces.filter((p) => !p.frame));
    const margin = 54;
    const x = content ? Math.max(18, content.x) : margin;
    // Below the last line on the page, or at the top of an empty one.
    const y = content && content.y + content.h + 24 < page.h - margin ? content.y + content.h + 24 : margin;
    const pieces = piecesForPastedText(text, style, x, y, () => ed.ids.piece++);
    if (!pieces.length) return 0;
    const pages = st.pages.map((p, i) => (i === pageIndex ? { ...p, pieces: [...p.pieces, ...pieces] } : p));
    const chords = pieces.filter((p) => p.chord).length;
    ed.commit(pages, {
      selection: new Set(pieces.map((p) => p.id)),
      status: `Pasted ${pieces.length - chords} line${pieces.length - chords === 1 ? '' : 's'}${chords ? ` and ${chords} chord${chords === 1 ? '' : 's'}` : ''} in the page's own style. Drag them where they go.`,
    });
    return pieces.length;
  };
}
