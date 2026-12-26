// Finding text in the song, and replacing it.
import { findOnPages, replaceIn, replaceInSong } from '../lib/pageWords.js';
import { measureText } from '../lib/text.js';

export function installFind(ed) {
  ed.findText = (query) => findOnPages(ed.getState().pages || [], query);

  /** Selects what was found, so it shows on the page. */
  ed.showFound = (match) => ed.set({ selection: new Set(match.ids), activePage: match.pageIndex, editing: null, quick: null });

  /**
   * Replaces the given matches (or every one). On a typed song the words are
   * changed in its text. Returns how many were changed.
   */
  ed.replaceText = (query, to, only = null) => {
    const st = ed.getState();
    if (st.write) {
      const { text, count } = replaceInSong(st.write.text, query, to);
      if (count) ed.setWrite({ text }, `Replaced “${query.trim()}” ${count} time${count === 1 ? '' : 's'}.`);
      return count;
    }
    const matches = only ? [only] : ed.findText(query);
    let pages = st.pages, count = 0;
    const done = new Set(), changed = new Set();
    for (const { pageIndex, words } of matches) {
      // Chords are changed as chords, and a phrase over several printed words is left alone.
      if (words.some((w) => w.chord) || new Set(words.map((w) => w.key)).size > 1) continue;
      const [word] = words, id = `${pageIndex}:${word.key}`;
      count++;
      if (done.has(id)) continue;
      done.add(id);
      if (word.kind === 'text') {
        pages = pages.map((page, i) => (i !== pageIndex ? page : { ...page, pieces: page.pieces.flatMap((p) => {
          if (p.id !== word.ids[0]) return [p];
          const next = { ...p, text: replaceIn(p.text, query, to) };
          if (!next.text.trim()) return [];
          changed.add(p.id);
          return [{ ...next, ...measureText(next) }];
        }) }));
      } else {
        const text = replaceIn(word.text, query, to).trim();
        const result = text ? ed.retyped(pages, pageIndex, word.key, text) : null;
        if (result) { pages = result.pages; changed.add(result.piece.id); } else count--;
      }
    }
    if (pages !== st.pages) ed.commit(pages, { selection: changed, status: `Replaced “${query.trim()}” ${count} time${count === 1 ? '' : 's'}.` });
    return pages !== st.pages ? count : 0;
  };
}
