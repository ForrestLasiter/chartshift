// Getting around the pages with the mouse: Ctrl+wheel (or a touchpad pinch)
// zooms at the pointer, and Space-drag or the middle button moves the view.
import { useEffect } from 'react';
import { flushSync } from 'react-dom';

const MIN = 0.3, MAX = 4;

export function useCanvasMoves(area, editor, active) {
  useEffect(() => {
    const el = area.current;
    if (!active || !el) return undefined;

    const onWheel = (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const from = editor.getState().zoom;
      const to = Math.max(MIN, Math.min(MAX, Math.round(from * Math.exp(-Math.max(-40, Math.min(40, e.deltaY)) * 0.004) * 1000) / 1000));
      if (to === from) return;
      // Keep the spot under the pointer where it is.
      const sheets = [...el.querySelectorAll('.sheet')];
      const at = Math.max(0, sheets.findIndex((s) => { const r = s.getBoundingClientRect(); return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom; }));
      const before = sheets[at].getBoundingClientRect();
      const px = (e.clientX - before.left) / from, py = (e.clientY - before.top) / from;
      flushSync(() => editor.set({ zoom: to }));
      const after = sheets[at].getBoundingClientRect();
      el.scrollLeft += after.left + px * to - e.clientX;
      el.scrollTop += after.top + py * to - e.clientY;
    };

    let space = false, pan = null;
    const typing = (t) => /^(INPUT|TEXTAREA|SELECT|BUTTON|SUMMARY)$/.test(t.tagName) || !!t.closest?.('dialog');
    const onKeyDown = (e) => {
      if (e.key !== ' ' || typing(e.target)) return;
      e.preventDefault(); // Space would scroll the view
      space = true;
      el.classList.add('can-pan');
    };
    const stopSpace = () => { space = false; if (!pan) el.classList.remove('can-pan'); };
    const onKeyUp = (e) => { if (e.key === ' ') stopSpace(); };
    const onDown = (e) => {
      if (e.button !== 1 && !(space && e.button === 0)) return;
      // Before the page sees it, or it would start a selection.
      e.preventDefault();
      e.stopPropagation();
      pan = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
      el.classList.add('can-pan', 'panning');
    };
    const onMove = (e) => {
      if (!pan) return;
      el.scrollLeft = pan.left - (e.clientX - pan.x);
      el.scrollTop = pan.top - (e.clientY - pan.y);
    };
    const onUp = () => {
      if (!pan) return;
      pan = null;
      el.classList.remove('panning');
      if (!space) el.classList.remove('can-pan');
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('pointerdown', onDown, true);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', stopSpace);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', stopSpace);
    };
  }, [area, editor, active]);
}
