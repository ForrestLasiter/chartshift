// The little box that opens on the page to change one chord or word.
import { useEffect, useId, useRef, useState } from 'react';
import { chordsInKey } from './lib/chords.js';
import { Icon } from './icons.jsx';

const WIDTH = 296;

export function QuickBox({ editor, quick, page, zoom }) {
  const [text, setText] = useState(quick.text === '?' ? '' : quick.text);
  const [all, setAll] = useState(false);
  const [error, setError] = useState('');
  const input = useRef(null);
  const id = useId();
  const word = quick.kind === 'word';
  const palette = word ? [] : chordsInKey(editor.songKey());

  useEffect(() => { input.current.focus(); input.current.select(); }, []);

  // Closing puts the keyboard back on the page it came from.
  const refocus = () => document.querySelectorAll('.sheet canvas')[quick.pageIndex]?.focus({ preventScroll: true });
  const close = () => { editor.endQuick(); refocus(); };
  const apply = (value) => {
    const problem = editor.applyQuick(value, { all });
    if (problem) { setError(problem); input.current?.focus(); } else refocus();
  };

  const left = Math.max(4, Math.min(quick.rect.x * zoom - 8, page.w * zoom - WIDTH - 4));
  const below = (quick.rect.y + quick.rect.h) * zoom + 8;
  const flip = below + 210 > page.h * zoom && quick.rect.y * zoom > 220;
  const title = quick.kind === 'new' ? 'Add a chord' : word ? 'Change this word' : 'Change this chord';
  return (
    <form className={`quick${flip ? ' above' : ''}`} role="dialog" aria-label={title}
      style={flip ? { left, bottom: (page.h - quick.rect.y) * zoom + 8, width: WIDTH } : { left, top: below, width: WIDTH }}
      onSubmit={(e) => { e.preventDefault(); apply(text); }}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); close(); } }}>
      <label className="field" htmlFor={id}>{title}</label>
      <div className="row">
        <input id={id} ref={input} className="grow" type="text" value={text} maxLength={word ? 200 : 24} spellCheck={false} autoComplete="off"
          placeholder={word ? '' : 'e.g. Em7 or D/F#'} aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined}
          onChange={(e) => { setText(e.target.value); setError(''); }} />
        <button type="submit" className="btn primary">{quick.kind === 'new' ? 'Add' : 'Change'}</button>
      </div>
      {error && <p id={`${id}-error`} className="error" role="alert">{error}</p>}
      {palette.length > 0 && (
        <div className="quick-chords" role="group" aria-label="Chords in this key">
          {palette.map((c) => <button key={c.name} type="button" className="chip" aria-label={`Use ${c.name}`} onClick={() => apply(c.name)}>{c.name}</button>)}
        </div>
      )}
      {quick.kind === 'chord' && quick.same > 1 && (
        <label className="check"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />Change all {quick.same} {quick.text} chords in the song</label>
      )}
      {quick.kind === 'chord' && !editor.getState().write && (
        <button type="button" className="btn danger quick-remove" onClick={() => { editor.removeQuick(); refocus(); }}><Icon name="trash" />Remove this chord</button>
      )}
    </form>
  );
}
