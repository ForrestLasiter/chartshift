// Drawing on the page with the highlighter and the pen (see lib/ink.js).
import { INK_STYLES, inkPiece } from '../lib/ink.js';

export { INK_STYLES };

export function installInk(ed) {
  ed.addInk = (pageIndex, stroke, tool) => {
    if (!stroke.length) return;
    const st = ed.getState();
    const piece = { id: ed.ids.piece++, ...inkPiece(stroke, st.inkStyles[tool]) };
    const pages = st.pages.map((page, i) => (i === pageIndex ? { ...page, pieces: [...page.pieces, piece] } : page));
    ed.commit(pages, { selection: new Set(), activePage: pageIndex, status: tool === 'highlight' ? 'Highlighted.' : 'Drew a line.' });
  };
  ed.setInkStyle = (tool, patch) => {
    const { inkStyles } = ed.getState();
    ed.set({ inkStyles: { ...inkStyles, [tool]: { ...inkStyles[tool], ...patch } } });
  };
  /** Removes every pen and highlighter mark in the song. */
  ed.clearInk = () => {
    const ids = new Set(ed.getState().pages.flatMap((page) => page.pieces.filter((p) => p.kind === 'ink').map((p) => p.id)));
    if (ids.size) ed.deleteIds(ids, `Removed ${ids.size} drawn mark${ids.size === 1 ? '' : 's'}.`);
    else ed.set({ status: 'There are no drawn marks to remove.' });
  };
}
