// Find (Ctrl+F) and replace, in a bar over the pages.
import { useEffect, useMemo, useRef, useState } from 'react';
import { IconButton } from './ui.jsx';
import { Icon } from './icons.jsx';

export function FindBar({ editor, pages, write, onClose }) {
  const [query, setQuery] = useState('');
  const [to, setTo] = useState('');
  const [at, setAt] = useState(0);
  const [news, setNews] = useState('');
  const input = useRef(null);
  const found = useMemo(() => editor.findText(query), [editor, pages, query]);
  const index = found.length ? Math.min(at, found.length - 1) : -1;

  useEffect(() => { input.current.focus(); }, []);
  const show = (i, list = found) => {
    if (!list.length) return;
    const next = (i + list.length) % list.length;
    setAt(next);
    editor.showFound(list[next]);
    const { pageIndex, x, y, w, h } = list[next], z = editor.getState().zoom;
    const sheet = document.querySelectorAll('.sheet')[pageIndex], area = sheet?.closest('.workspace');
    if (!area) return;
    const s = sheet.getBoundingClientRect(), a = area.getBoundingClientRect();
    const top = s.top + y * z, left = s.left + x * z;
    if (top < a.top + 70 || top + h * z > a.bottom - 30) area.scrollTop += top - a.top - a.height / 3;
    if (left < a.left || left + w * z > a.right) area.scrollLeft += left - a.left - a.width / 3;
  };
  const search = (value) => { setQuery(value); setNews(''); show(0, editor.findText(value)); setAt(0); };
  const replace = (only) => {
    const n = editor.replaceText(query, to, only);
    setNews(n ? `Replaced ${n}.` : 'Nothing was replaced: change chords by double-clicking them, and printed words one at a time.');
  };
  const count = !query.trim() ? '' : found.length ? `${index + 1} of ${found.length}` : 'Not found';
  return (
    <form className="find-bar" role="search" aria-label="Find in this song"
      onSubmit={(e) => { e.preventDefault(); show(at + 1); }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
        else if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); show(at - 1); }
      }}>
      <div className="row">
        <label className="search grow"><span className="sr-only">Find</span><Icon name="search" /><input ref={input} type="search" value={query} placeholder="Find words or a chord" onChange={(e) => search(e.target.value)} /></label>
        <span className="find-count" role="status">{count}</span>
        <IconButton icon="chevronLeft" label="Previous match" hint="Previous match (Shift+Enter)" disabled={!found.length} onClick={() => show(at - 1)} />
        <IconButton icon="chevronRight" label="Next match" hint="Next match (Enter)" disabled={!found.length} onClick={() => show(at + 1)} />
        <IconButton icon="close" label="Close find" hint="Close (Esc)" onClick={onClose} />
      </div>
      <div className="row">
        <input className="grow" type="text" value={to} maxLength={200} aria-label="Replace with" placeholder="Replace with" onChange={(e) => setTo(e.target.value)} />
        {!write && <button type="button" className="btn outline" disabled={!found.length} onClick={() => replace(found[index])}>Replace</button>}
        <button type="button" className="btn outline" disabled={!found.length} onClick={() => replace(null)}>Replace all</button>
      </div>
      <p className="find-news" role="status">{news}</p>
    </form>
  );
}
