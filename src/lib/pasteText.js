// Song text pasted from a website (Ultimate Guitar and the like), where the
// chords sit on their own line above the words, spaced to line up with them:
//
//   [Verse 1]
//   G          C        G
//   Amazing grace, how sweet the sound
//
// turned into ChordPro, with each chord in brackets where it is played:
// "[G]Amazing grace, [C]how sweet the [G]sound". Pure, no DOM.
import { isChord, isChordLine, isNeutral } from './chords.js';
import { headingOf } from './chordpro.js';

// Ultimate Guitar's own markup, as copied from its editor or print view.
const UG_MARKUP = /\[\/?(?:ch|tab)\]/gi;

/** The pasted text tidied: no-break spaces, tabs and site markup out. */
export function cleanPasted(text) {
  return String(text)
    .replace(/\r\n?/g, '\n')
    .replace(/[   ]/g, ' ')
    .replace(/\t/g, '    ')
    .replace(UG_MARKUP, '')
    .split('\n').map((l) => l.replace(/\s+$/, '')).join('\n');
}

const tokensOf = (line) => {
  const out = [];
  const re = /\S+/g;
  let m;
  while ((m = re.exec(line))) out.push({ text: m[0], column: m.index });
  return out;
};

/** A line of chords (and bar lines, "N.C.", "x2"), not words. */
export function isChordRow(line) {
  if (!line.trim() || line.includes('[')) return false;
  return isChordLine(tokensOf(line).map((t) => t.text));
}

// A line of guitar tab: e|--3--| and the like.
const isTabRow = (line) => /^\s*[a-gA-G][#b]?\s*[|:]/.test(line) && /[-–]{3,}/.test(line);

/** True when text looks like chords written above the words (needs converting). */
export function looksLikeChordsOverWords(text) {
  const lines = cleanPasted(text).split('\n');
  return lines.some((line) => isChordRow(line)) && !lines.some((line) => /\[[A-G][^\]\s]*\][A-Za-z]/.test(line));
}

/** Puts each chord of a chord row into the words below it, at its column. */
export function mergeRow(chordRow, words) {
  const chords = tokensOf(chordRow);
  let out = words;
  // From the right, so earlier columns stay where they are.
  for (const chord of [...chords].reverse()) {
    const name = chord.text;
    const mark = isChord(name) ? `[${name}]` : isNeutral(name) ? `[${name}]` : name;
    let at = chord.column;
    if (at > out.length) out = out + ' '.repeat(at - out.length);
    // A chord a space or two before a word belongs on the word ("like [D]me").
    else if (out[at] === ' ') {
      const next = out.slice(at).search(/\S/);
      if (next > 0 && next <= 2) at += next;
    }
    out = out.slice(0, at) + mark + out.slice(at);
  }
  return out.replace(/\s+$/, '');
}

/**
 * Converts chords-above-words text to ChordPro text. Headings ("[Verse 1]",
 * "Chorus") stay on their own lines, a chord row with no words under it
 * becomes a row of bracketed chords, and runs of tab lines are kept in a tab
 * block so their spacing survives.
 */
export function chordsOverWordsToChordPro(text) {
  const lines = cleanPasted(text).split('\n');
  const out = [];
  let inTab = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (isTabRow(line)) {
      if (!inTab) { out.push('{start_of_tab}'); inTab = true; }
      out.push(line);
      continue;
    }
    if (inTab) { out.push('{end_of_tab}'); inTab = false; }
    if (isChordRow(line)) {
      const next = lines[i + 1];
      const wordsFollow = next != null && next.trim() && !isChordRow(next) && !headingOf(next) && !isTabRow(next);
      if (wordsFollow) { out.push(mergeRow(line, next)); i++; continue; }
      out.push(tokensOf(line).map((t) => (isChord(t.text) || isNeutral(t.text) ? `[${t.text}]` : t.text)).join(' '));
      continue;
    }
    out.push(line);
  }
  if (inTab) out.push('{end_of_tab}');
  // Several blank lines in a row (common in copied pages) become one.
  return out.join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+|\n+$/g, '') + '\n';
}

/** Pasted text ready for the Write tab: converted when it needs to be. */
export const pastedSongText = (text) => (looksLikeChordsOverWords(text) ? chordsOverWordsToChordPro(text) : cleanPasted(text));
