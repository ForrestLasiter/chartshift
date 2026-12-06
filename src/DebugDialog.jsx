import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Modal } from './dialogs.jsx';
import { Icon } from './icons.jsx';
import { clearLog, getEntries, logReport, onLog } from './lib/debugLog.js';
import * as platform from './lib/platform.js';

const LEVELS = [
  { id: 'all', label: 'Everything' },
  { id: 'problems', label: 'Warnings and errors' },
  { id: 'status', label: 'What the app did' },
];

// What is open, in numbers: enough to tell what kind of song a report is about.
function songFacts(st) {
  if (!st.pages) return ['Song: none open'];
  const pieces = st.pages.reduce((n, p) => n + p.pieces.length, 0);
  const chords = st.pages.reduce((n, p) => n + p.pieces.filter((x) => x.chord).length, 0);
  const unread = st.pages.reduce((n, p) => n + p.pieces.filter((x) => x.chord === '?').length, 0);
  return [
    `Song: ${st.name || 'Untitled'} (${st.write ? 'typed song' : 'chart from a PDF or picture'}), ${st.pages.length} page(s), ${pieces} pieces, ${chords} chord pieces${unread ? `, ${unread} unread (“?”)` : ''}`,
    `Saved: ${st.savedAs ? `as “${st.savedAs}”` : 'not in the library'}${st.dirty ? ', with unsaved changes' : ''}`,
  ];
}

// A log of what ChartShift has been doing, for working out what went wrong.
export function DebugDialog({ editor, onClose }) {
  const id = useId();
  const entries = useSyncExternalStore(onLog, getEntries);
  const [filter, setFilter] = useState('all');
  const [info, setInfo] = useState(null);
  const [note, setNote] = useState('');
  const list = useRef(null);
  useEffect(() => { platform.debug?.info().then(setInfo, () => {}); }, []);
  useEffect(() => { if (list.current) list.current.scrollTop = list.current.scrollHeight; }, [entries.length, filter]);
  const shown = useMemo(() => entries.filter((e) => filter === 'all'
    || (filter === 'problems' && (e.level === 'warn' || e.level === 'error'))
    || (filter === 'status' && (e.level === 'status' || e.level === 'action'))), [entries, filter]);
  const problems = entries.filter((e) => e.level === 'error').length;
  const header = () => [
    `ChartShift debug log, ${new Date().toLocaleString()}`,
    info ? `ChartShift ${info.version} (Electron ${info.electron}, ${info.os} ${info.arch}${info.packaged ? '' : ', development build'})` : `ChartShift in a browser (${navigator.userAgent})`,
    ...songFacts(editor.getState()),
  ];
  const copy = async () => {
    try { await platform.writeClipboardText(logReport(header())); setNote('Copied. Paste it into a message or email.'); }
    catch { setNote('Could not copy. Use “Save to a file” instead.'); }
  };
  const save = async () => {
    const data = new TextEncoder().encode(logReport(header()));
    const saved = await platform.saveFile({ kind: 'log', suggestedName: `ChartShift debug log ${new Date().toISOString().slice(0, 10)}.txt`, data });
    if (saved) setNote(`Saved ${saved.name}.`);
  };
  return (
    <Modal title="Debug console" onClose={onClose} wide
      footer={(
        <>
          {platform.debug && <button type="button" className="btn outline" onClick={() => platform.debug.devtools()}>Developer tools</button>}
          <button type="button" className="btn outline" onClick={() => { clearLog(); setNote('Cleared.'); }}>Clear</button>
          <button type="button" className="btn outline" onClick={save}><Icon name="save" />Save to a file…</button>
          <button type="button" className="btn primary" onClick={copy}><Icon name="copy" />Copy all</button>
        </>
      )}>
      <div className="modal-body">
        <p>Everything ChartShift has done since it started, with any warnings and errors. If something goes wrong, copy this (or save it) and send it with the song. {problems ? <strong>{problems} error{problems === 1 ? '' : 's'} so far.</strong> : 'No errors so far.'}</p>
        <ul className="debug-facts">{header().slice(1).map((line) => <li key={line}>{line}</li>)}</ul>
        <label className="field" htmlFor={`${id}-filter`}>Show
          <select id={`${id}-filter`} value={filter} onChange={(e) => setFilter(e.target.value)}>
            {LEVELS.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
          </select>
        </label>
        <ol ref={list} className="debug-log" tabIndex={0} aria-label="Log, oldest first">
          {shown.map((e, i) => (
            <li key={i} className={`debug-${e.level}`}>
              <time>{e.time.toTimeString().slice(0, 8)}</time>
              <span className="debug-level">{e.level}</span>
              <span className="debug-text">{e.text}</span>
            </li>
          ))}
          {!shown.length && <li className="muted">Nothing here yet.</li>}
        </ol>
        {note && <p role="status">{note}</p>}
      </div>
    </Modal>
  );
}
