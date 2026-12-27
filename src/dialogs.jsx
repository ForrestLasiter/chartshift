import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { boundsOf, renderPageCanvas } from './lib/render.js';
import { isChord } from './lib/chords.js';
import { library, writeClipboardText } from './lib/platform.js';
import { PAPERS, defaultChoice, describeSheet, nearestPaper, pageSizes, placeOnSheet, planPrint } from './lib/printPlan.js';
import { Icon } from './icons.jsx';
import { IconButton, Menu, TabPanel, Tabs } from './ui.jsx';
import { SORTS, allTags, gatherInfo, searchSongs, setlistLength, setlistText, songsIn, sortSongs } from './lib/songInfo.js';
import { getPref, setPref } from './lib/prefs.js';
import { keyName, parseKey } from './lib/chords.js';
import { KeySelect, TIMES } from './WriteTab.jsx';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// A native modal <dialog>: the browser traps Tab inside it, closes it on
// Escape, and returns focus to whatever opened it.
export function Modal({ title, onClose, children, footer, wide, preview, tall }) {
  const ref = useRef(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement;
    if (!dialog.open) dialog.showModal();
    // Start on the first control of the content rather than the Close button.
    dialog.querySelector(':is(.modal-body, .preview-options) :is(input:checked, input:not([type=radio]), select, button, [tabindex="0"])')?.focus();
    return () => {
      dialog.close();
      // By now React has removed the dialog, so the browser can no longer
      // return focus by itself: put it back on whatever opened the dialog.
      if (opener && opener.isConnected && opener !== document.body) opener.focus();
    };
  }, []);
  return (
    <dialog ref={ref} className={`modal${wide ? ' wide' : ''}${preview ? ' preview' : ''}${tall ? ' tall' : ''}`} aria-labelledby={titleId}
      onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <header className="modal-head">
        <h2 id={titleId}>{title}</h2>
        <IconButton icon="close" label={`Close ${title}`} hint="Close (Esc)" onClick={onClose} />
      </header>
      {children}
      {footer && <footer className="modal-foot">{footer}</footer>}
    </dialog>
  );
}

export function NameDialog({ title, label, initial, action, onSubmit, onClose }) {
  const [name, setName] = useState(initial);
  const [error, setError] = useState('');
  const id = useId();
  const submit = async (e) => {
    e.preventDefault();
    if (!name.trim()) return setError('Type a name first.');
    try { await onSubmit(name.trim()); } catch (err) { setError(err.message); }
  };
  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="modal-body">
          <label className="field" htmlFor={id}>{label}</label>
          <input id={id} type="text" value={name} autoFocus maxLength={120}
            onChange={(e) => { setName(e.target.value); setError(''); }} aria-describedby={error ? `${id}-error` : undefined} />
          {error && <p id={`${id}-error`} className="error" role="alert">{error}</p>}
          <p className="muted">Songs are kept in the library folder so they stay editable.</p>
        </div>
        <footer className="modal-foot">
          <button type="button" className="btn outline" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary">{action}</button>
        </footer>
      </form>
    </Modal>
  );
}

// Small picture of a chord as it appears on the page.
function ChordCrop({ entry, atlases }) {
  const ref = useRef(null);
  useEffect(() => {
    const canvas = ref.current;
    const b = boundsOf(entry.pieces);
    const scale = Math.min(4, 30 / Math.max(b.h, 1));
    canvas.width = Math.ceil(b.w * scale) + 8;
    canvas.height = Math.ceil(b.h * scale) + 8;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (const p of entry.pieces) {
      if (p.kind === 'text') {
        ctx.fillStyle = p.color;
        ctx.font = `${p.bold ? 'bold ' : ''}${p.size * scale}px ${p.font}`;
        ctx.textBaseline = 'top';
        ctx.fillText(p.text, 4, 4 + p.size * scale * 0.1);
      } else {
        ctx.drawImage(atlases[p.atlas], p.sx, p.sy, p.sw, p.sh, 4 + (p.x - b.x) * scale, 4 + (p.y - b.y) * scale, p.w * scale, p.h * scale);
      }
    }
  }, [entry, atlases]);
  return <canvas ref={ref} className="crop" role="img" aria-label={`How this chord looks on the page (read as ${entry.text})`} />;
}

// Two things can be done to each chord here, and they are kept apart:
// "Reads as" corrects what ChartShift read from a scan (the page does not
// change), and "Change to" puts a different chord on the page.
export function ChordReviewDialog({ editor, onClose }) {
  const chords = useMemo(() => editor.chordList(), [editor]);
  const written = !!editor.getState().write;
  const [values, setValues] = useState(() => new Map(chords.map((c) => [c.key, c.text])));
  const [changes, setChanges] = useState(() => new Map());
  const set = (key, value) => setValues((old) => new Map(old).set(key, value));
  const setChange = (key, value) => setChanges((old) => new Map(old).set(key, value));
  const invalid = chords.filter((c) => (values.get(c.key) && !isChord(values.get(c.key))) || (changes.get(c.key)?.trim() && !isChord(changes.get(c.key).trim())));
  const changed = chords.filter((c) => changes.get(c.key)?.trim() && changes.get(c.key).trim() !== c.text).length;
  const apply = () => {
    const edits = new Map(), moves = new Map();
    for (const c of chords) {
      if (values.get(c.key) !== c.text) edits.set(c.key, values.get(c.key).trim());
      const to = changes.get(c.key)?.trim();
      if (to && to !== c.text) moves.set(c.key, to);
    }
    // Readings first, so a chord can be corrected and changed in one go.
    if (edits.size) editor.reviewChords(edits);
    if (moves.size) editor.changeChords(moves);
    onClose();
  };
  return (
    <Modal title="Check the chords" onClose={onClose} wide
      footer={chords.length ? (
        <>
          <button type="button" className="btn outline" onClick={onClose}>Cancel</button>
          <button type="button" className="btn primary" onClick={apply} disabled={invalid.length > 0}>{changed ? `Save and change ${plural(changed, 'chord')} on the page` : 'Save'}</button>
        </>
      ) : <button type="button" className="btn primary" onClick={onClose}>Close</button>}>
      <div className="modal-body">
        {chords.length ? (
          <>
            {written
              ? <p>Every chord in the song. Type a new chord under <strong>Change to</strong> to change it on the page. (To change the key of the whole song, use Transpose on the Chords tab.)</p>
              : <p>Each picture is a chord from the page. <strong>Reads as</strong> is what ChartShift read: fix it if it is wrong (clear it if it is not a chord); the page stays as it is. To put a <em>different</em> chord on the page, type it under <strong>Change to</strong>. (To change the key of the whole song, use Transpose instead.)</p>}
            <ul className="review">
              {chords.map((c, i) => {
                const to = changes.get(c.key) || '';
                return (
                  <li key={c.key}>
                    {written ? <strong className="review-name">{c.text}</strong> : <ChordCrop entry={c} atlases={editor.atlases} />}
                    {!written && (
                      <label className="review-field"><span aria-hidden="true">Reads as</span>
                        <input type="text" value={values.get(c.key)} onChange={(e) => set(c.key, e.target.value)}
                          aria-label={`Chord ${i + 1} of ${chords.length}, page ${c.pageIndex + 1}: reads as`}
                          aria-invalid={!!values.get(c.key) && !isChord(values.get(c.key))} spellCheck={false} />
                      </label>
                    )}
                    <label className="review-field"><span aria-hidden="true">Change to</span>
                      <input type="text" value={to} placeholder={written ? c.text : ''} onChange={(e) => setChange(c.key, e.target.value)}
                        aria-label={`Chord ${i + 1} of ${chords.length}, page ${c.pageIndex + 1}: change to (leave empty to keep ${values.get(c.key) || c.text})`}
                        aria-invalid={!!to.trim() && !isChord(to.trim())} spellCheck={false} />
                    </label>
                  </li>
                );
              })}
            </ul>
            {invalid.length > 0 && <p className="error" role="alert">{plural(invalid.length, 'box')}{invalid.length === 1 ? ' is' : 'es are'} not a chord name (outlined in red). Fix or clear {invalid.length === 1 ? 'it' : 'them'}.</p>}
          </>
        ) : (
          <p>No chords have been found yet. For a scanned page, use “Read text from scan” first. You can also select a chord on the page and use “Mark” under More chord tools.</p>
        )}
      </div>
    </Modal>
  );
}

// What happened when library files were copied or imported (see songStore.mergeInto).
function describeMerge(result, verb) {
  const parts = [`${plural(result.copied, 'file')} ${verb}`];
  if (result.identical) parts.push(`${result.identical} already there and identical`);
  if (result.conflicts?.length) {
    parts.push(`${plural(result.conflicts.length, 'file')} had a different version of the same name already there, so both were kept: ${result.conflicts.map((c) => `“${c.savedAs}”`).join(', ')}`);
  }
  return parts.join('; ') + '.';
}

const LIBRARY_TABS = [{ id: 'songs', label: 'Songs' }, { id: 'setlists', label: 'Setlists' }, { id: 'folder', label: 'Folder and sync' }];

// "A (+2)": the key a song would be played in, moved by some half steps.
function shiftLabel(shift, key) {
  const from = parseKey(key);
  const name = from ? keyName({ index: (from.index + shift + 24) % 12, minor: from.minor }) : '';
  if (!shift) return name ? `${name} (as saved)` : 'As saved';
  return `${name ? `${name} ` : ''}(${shift > 0 ? '+' : '−'}${Math.abs(shift)})`;
}
const SHIFTS = [-6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6];

const SERVICE_ITEMS = ['Welcome', 'Announcements', 'Prayer', 'Reading', 'Offering', 'Communion', 'Sermon', 'Benediction'];

// A setlist's songs in playing order, with the other parts of the service among them. Rows are dragged by their handle, or
// moved with the arrow buttons.
function SetlistSongs({ setlist, known, infos, onChange }) {
  const [drag, setDrag] = useState(null); // { from, over }
  const rows = setlist.songs.map((name, i) => ({ name, shift: 0, note: '', ...setlist.extras?.[i] }));
  const save = (next) => onChange(next.map((r) => r.name), next.map(({ shift, note, item, minutes }) => ({ shift, note, item, minutes })));
  const move = (from, to) => { const next = rows.slice(); next.splice(to, 0, ...next.splice(from, 1)); save(next); };
  const patch = (i, change) => save(rows.map((r, j) => (j === i ? { ...r, ...change } : r)));
  const drop = () => { if (drag && drag.over != null && drag.over !== drag.from) move(drag.from, drag.over); setDrag(null); };
  return (
    <ol className="list setlist-songs">
      {rows.map((row, i) => (
        <li key={`${row.name}-${i}`} className={drag?.over === i && drag.from !== i ? (drag.from < i ? 'drop-after' : 'drop-before') : undefined}
          onDragOver={(e) => { if (!drag) return; e.preventDefault(); if (drag.over !== i) setDrag({ ...drag, over: i }); }}
          onDrop={(e) => { e.preventDefault(); drop(); }}>
          <span className="grip" draggable title="Drag to change the order" aria-hidden="true"
            onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('application/x-chartshift-row', String(i)); e.dataTransfer.setDragImage(e.target.closest('li'), 12, 12); setDrag({ from: i, over: null }); }}
            onDragEnd={() => setDrag(null)}><Icon name="grip" /></span>
          {row.item ? (
            <label className="name item-name"><span aria-hidden="true">{i + 1}.</span>
              <input key={row.name} type="text" defaultValue={row.name} maxLength={120} aria-label={`Name of item ${i + 1}, not a song`}
                onBlur={(e) => { const name = e.target.value.trim(); if (!name) e.target.value = row.name; else if (name !== row.name) patch(i, { name }); }} onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); }} />
            </label>
          ) : <span className="name">{i + 1}. {row.name}{!known.has(row.name) && <em className="error"> (missing from the library)</em>}</span>}
          {!row.item && <select value={row.shift} aria-label={`Key to play ${row.name} in`} title="The key to play it in, in this setlist only" onChange={(e) => patch(i, { shift: Number(e.target.value) })}>
            {(SHIFTS.includes(row.shift) ? SHIFTS : [...SHIFTS, row.shift]).map((n) => <option key={n} value={n}>{shiftLabel(n, infos.get(row.name)?.key)}</option>)}
          </select>}
          <input key={row.note} type="text" className="note-field" defaultValue={row.note} maxLength={200} placeholder="Note" aria-label={`Note for ${row.name}, shown in Perform mode`}
            onBlur={(e) => { if (e.target.value !== row.note) patch(i, { note: e.target.value }); }} onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); }} />
          <label className="minutes"><input key={row.minutes || ''} type="number" min="1" max="180" step="1" defaultValue={row.minutes || ''} placeholder="–" aria-label={`Minutes for ${row.name}`}
            onBlur={(e) => { const n = Math.round(Number(e.target.value)); const minutes = n > 0 ? Math.min(180, n) : undefined; e.target.value = minutes || ''; if (minutes !== row.minutes) patch(i, { minutes }); }}
            onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); }} /><span aria-hidden="true">min</span></label>
          <span className="cluster">
            <IconButton icon="arrowUp" label={`Move ${row.name} earlier`} disabled={i === 0} onClick={() => move(i, i - 1)} />
            <IconButton icon="arrowDown" label={`Move ${row.name} later`} disabled={i === rows.length - 1} onClick={() => move(i, i + 1)} />
            <IconButton icon="close" label={`Remove ${row.name} from the setlist`} onClick={() => save(rows.filter((_, j) => j !== i))} />
          </span>
        </li>
      ))}
    </ol>
  );
}

// Songs to add to a setlist: type to narrow the list, Enter adds the first.
function AddSongs({ songs, infos, starred, setlist, onAdd, onAddItem }) {
  const [query, setQuery] = useState('');
  const rows = sortSongs(searchSongs(songs, infos, query), 'name', starred);
  const add = (name) => { onAdd(name); setQuery(''); };
  return (
    <div className="add-songs" role="group" aria-label="Add songs to the setlist">
      <div className="row bottom">
      <label className="field grow">Add songs
        <input type="search" value={query} placeholder="Type a title, writer, tag or a line of the words; Enter adds the first" onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && query.trim() && rows.length) { e.preventDefault(); add(rows[0].song.name); } }} />
      </label>
      <Menu label="Add something that is not a song" icon="plus" text="Add item" items={[...SERVICE_ITEMS, 'Something else'].map((name) => ({ label: name, onSelect: () => onAddItem(name) }))} />
      </div>
      {rows.length ? (
        <ul>
          {rows.map(({ song, info, found }) => {
            const times = songsIn(setlist).filter((n) => n === song.name).length;
            return (
              <li key={song.name}>
                <button type="button" aria-label={`Add ${song.name}${times ? ', already in the setlist' : ''}`} onClick={() => add(song.name)}>
                  <Icon name={times ? 'check' : 'plus'} /><span className="name">{song.name}</span>
                  <span className="when">{found || [info?.key, times && 'in the setlist'].filter(Boolean).join(' · ')}</span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : <p className="empty">{songs.length ? 'No songs match that.' : 'The library has no songs yet.'}</p>}
    </div>
  );
}

export function LibraryDialog({ onClose, onOpenSong, onRenamed, onSetlistPdf, onSetlistPrint, onOrderPrint, onPerform, onAddFiles, notify }) {
  const [tab, setTab] = useState('songs');
  const [infos, setInfos] = useState(() => new Map());
  const [sort, setSort] = useState(() => getPref('librarySort', 'name'));
  const [starred, setStarred] = useState(() => new Set(getPref('favourites', [])));
  const [onlyStarred, setOnlyStarred] = useState(false);
  const star = (names) => { setStarred(names); setPref('favourites', [...names]); };
  const [data, setData] = useState({ songs: [], setlists: [] });
  const [info, setInfo] = useState({ dir: '', clouds: [] });
  const [search, setSearch] = useState('');
  const [current, setCurrent] = useState('');
  const [newSetlist, setNewSetlist] = useState('');
  const [renaming, setRenaming] = useState(null);
  const [tagging, setTagging] = useState(null); // the song whose tags are being typed
  const [tag, setTag] = useState('');
  const [naming, setNaming] = useState(null); // 'rename' | 'copy': what is being done to the setlist
  const [message, setMessage] = useState('');

  const refresh = async () => {
    setData(await library.list());
    setInfo(await library.info());
  };
  useEffect(() => { refresh(); }, []);
  // Keys, writers and words are read in the background and remembered.
  const listing = data.songs.map((s) => `${s.name}|${s.modified}`).join('\n');
  useEffect(() => (data.songs.length ? gatherInfo(data.songs, library, setInfos) : undefined), [listing]); // eslint-disable-line react-hooks/exhaustive-deps
  const say = (text) => { setMessage(text); notify(text); };
  const guard = (task) => async (...args) => {
    try { await task(...args); } catch (error) { say(error.message); }
    await refresh();
  };

  const tags = allTags(data.songs);
  const shownTag = tags.some(([t]) => t === tag) ? tag : '';
  const rows = sortSongs(searchSongs(data.songs, infos, search), SORTS[sort] ? sort : 'name', starred).filter((r) => (!onlyStarred || starred.has(r.song.name)) && (!shownTag || r.song.tags?.includes(shownTag)));
  const setlist = data.setlists.find((s) => s.name === current) || data.setlists[0];
  const known = new Set(data.songs.map((s) => s.name));

  const removeSong = guard(async (name) => {
    if (!window.confirm(`Move “${name}” to the Recycle Bin?`)) return;
    await library.remove(name);
    say(`“${name}” moved to the Recycle Bin.`);
  });
  const rename = guard(async (from, to) => {
    setRenaming(null);
    if (to && to !== from) { const renamed = await library.rename(from, to); const setups = getPref('performSetups', {}); if (Object.hasOwn(setups, from)) { const { [from]: kept, ...rest } = setups; setPref('performSetups', { ...rest, [renamed]: kept }); } if (starred.has(from)) star(new Set([...starred].map((n) => (n === from ? renamed : n)))); onRenamed?.(from, renamed); say(`Renamed to “${renamed}”.`); }
  });
  const saveTags = guard(async (name, text) => {
    setTagging(null);
    const saved = await library.setTags(name, text.split(','));
    say(saved.length ? `“${name}” is tagged ${saved.join(', ')}.` : `“${name}” has no tags.`);
  });
  const nameSetlist = guard(async (setlist, how, name) => {
    if (!name || (how === 'rename' && name === setlist.name)) return setNaming(null);
    const made = how === 'rename' ? await library.renameSetlist(setlist.name, name) : await library.createSetlist(name, setlist.songs, setlist.extras);
    setNaming(null);
    setCurrent(made);
    say(how === 'rename' ? `Setlist renamed to “${made}”.` : `“${setlist.name}” copied to “${made}”.`);
  });
  const saveSetlist = guard(async (name, list, extras) => { await library.saveSetlist(name, list, extras); });
  const addTo = (s, name) => { saveSetlist(s.name, [...s.songs, name], [...s.songs.map((_, i) => s.extras?.[i] || null), null]); say(`Added “${name}” to ${s.name}.`); };
  const addItem = (s, name) => { saveSetlist(s.name, [...s.songs, name], [...s.songs.map((_, i) => s.extras?.[i] || null), { item: true }]); say(`Added “${name}” to ${s.name}. Click its name to change it.`); };
  const createSetlist = guard(async (e) => {
    e.preventDefault();
    const name = newSetlist.trim();
    if (!name) return;
    const made = await library.createSetlist(name, []);
    setCurrent(made);
    setNewSetlist('');
    say(`Setlist “${made}” created.`);
  });
  const removeSetlist = guard(async (name) => {
    if (!window.confirm(`Move the setlist “${name}” to the Recycle Bin? The songs in it are kept.`)) return;
    await library.removeSetlist(name);
    setCurrent('');
  });
  const exportAll = guard(async () => {
    const result = await library.exportAll();
    if (result) say(`Exported ${plural(result.count, 'file')} to ${result.path}.`);
  });
  const importAll = guard(async () => {
    const result = await library.importAll();
    if (!result) return;
    const refused = result.rejectedCount
      ? ` ${result.rejectedCount} could not be imported: ${result.rejected.map((r) => `${r.name} (${r.reason})`).join('; ')}${result.rejectedCount > result.rejected.length ? '; …' : ''}.`
      : '';
    const hymnals = result.hymnals ? ` ${plural(result.hymnals, 'hymnal')} with song numbers added.` : '';
    say(`Import finished: ${describeMerge(result, 'added')}${hymnals}${refused}`);
  });
  const setFolder = guard(async (cloudPath) => {
    const result = await library.setFolder(cloudPath);
    if (!result) return;
    if (result.unchanged) return say('That is already the library folder.');
    say(`The library folder is now ${result.dir}. ${describeMerge(result, 'copied across')} The previous folder (${result.previous}) was left as it was.`);
  });

  return (
    <Modal title="Song library" onClose={onClose} wide tall>
      <div className="modal-body">
        <Tabs label="Library" tabs={LIBRARY_TABS} value={tab} onChange={setTab} prefix="library" />

        {tab === 'songs' && (
          <TabPanel prefix="library" id="songs" className="stack">
            <div className="row wrap song-tools">
              <label className="search">
                <span className="sr-only">Search songs</span>
                <Icon name="search" />
                <input type="search" value={search} placeholder="Search by title, writer, tag or a line of the words" onChange={(e) => setSearch(e.target.value)} />
              </label>
              <button type="button" className="btn outline" title="Add PDFs, pictures, ChordPro, text or ChartShift files, as many as you like" onClick={guard(async () => { const report = await onAddFiles(); if (report) { say(report); await refresh(); } })}><Icon name="plus" />Add files…</button>
              <button type="button" className="btn outline" aria-pressed={onlyStarred} onClick={() => setOnlyStarred(!onlyStarred)}><Icon name="star" />Favourites</button>
              {tags.length > 0 && (
                <label className="inline">Tag
                  <select value={shownTag} onChange={(e) => setTag(e.target.value)}>
                    <option value="">All songs</option>
                    {tags.map(([name, count]) => <option key={name} value={name}>{name} ({count})</option>)}
                  </select>
                </label>
              )}
              <label className="inline">Sort by
                <select value={sort} onChange={(e) => { setSort(e.target.value); setPref('librarySort', e.target.value); }}>
                  {Object.entries(SORTS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                </select>
              </label>
            </div>
            {rows.length ? (
              <ul className="list songs">
                {rows.map(({ song, info, found }) => (
                  <li key={song.name}>
                    {renaming === song.name ? (
                      <form className="row grow" onSubmit={(e) => { e.preventDefault(); rename(song.name, e.target.elements.name.value.trim()); }}>
                        <input className="grow" name="name" type="text" defaultValue={song.name} autoFocus aria-label={`New name for ${song.name}`} maxLength={120} />
                        <button type="submit" className="btn primary">Save name</button>
                        <button type="button" className="btn outline" onClick={() => setRenaming(null)}>Cancel</button>
                      </form>
                    ) : tagging === song.name ? (
                      <form className="row grow" onSubmit={(e) => { e.preventDefault(); saveTags(song.name, e.target.elements.tags.value); }}>
                        <strong className="tagging">{song.name}</strong>
                        <input className="grow" name="tags" type="text" defaultValue={(song.tags || []).join(', ')} autoFocus maxLength={400} placeholder="e.g. Christmas, Communion, slow" aria-label={`Tags for ${song.name}, with commas between`} />
                        <button type="submit" className="btn primary">Save tags</button>
                        <button type="button" className="btn outline" onClick={() => setTagging(null)}>Cancel</button>
                      </form>
                    ) : (
                      <>
                        <IconButton icon="star" label={`Favourite: ${song.name}`} className="star" aria-pressed={starred.has(song.name)}
                          onClick={() => { const next = new Set(starred); if (!next.delete(song.name)) next.add(song.name); star(next); }} />
                        <button type="button" className="song-row" onClick={() => onOpenSong(song.name)} aria-label={`Open ${song.name}`}>
                          <span className="name">{song.name}</span>
                          <span className="when">{[info?.artist, info?.pages > 1 && plural(info.pages, 'page'), new Date(song.modified).toLocaleDateString()].filter(Boolean).join(' · ')}</span>
                          {found && <span className="when found">{found}</span>}
                        </button>
                        {song.tags?.map((t) => <button key={t} type="button" className="tag" title={`Show only songs tagged ${t}`} aria-label={`Show only ${t} songs`} aria-pressed={shownTag === t} onClick={() => setTag(shownTag === t ? '' : t)}>{t}</button>)}
                        {info?.key && <span className="key-tag" title={`Key of ${info.key}`}><span className="sr-only">Key of </span>{info.key}</span>}
                        <Menu label={`More for ${song.name}`} items={[
                          { label: 'Open', icon: 'folder', onSelect: () => onOpenSong(song.name) },
                          { label: 'Perform', icon: 'play', onSelect: () => onPerform({ name: '', songs: [song.name] }) },
                          ...data.setlists.map((s) => ({ label: `Add to “${s.name}”`, icon: 'plus', onSelect: () => addTo(s, song.name) })),
                          { label: 'Rename', icon: 'edit', onSelect: () => { setTagging(null); setRenaming(song.name); } },
                          { label: 'Tags…', icon: 'tag', onSelect: () => { setRenaming(null); setTagging(song.name); } },
                          { label: 'Move to the Recycle Bin', icon: 'trash', danger: true, onSelect: () => removeSong(song.name) },
                        ]} />
                      </>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="empty">{!data.songs.length ? 'No songs saved yet. Open a PDF, then use Save to add it here.' : onlyStarred && !search ? 'No favourites yet. Click the star beside a song.' : 'No songs match that search.'}</p>
            )}
          </TabPanel>
        )}

        {tab === 'setlists' && (
          <TabPanel prefix="library" id="setlists" className="stack">
            <form className="row bottom" onSubmit={createSetlist}>
              <label className="field grow">New setlist
                <input type="text" value={newSetlist} onChange={(e) => setNewSetlist(e.target.value)} placeholder="e.g. Sunday 12 October" maxLength={120} />
              </label>
              <button type="submit" className="btn outline">Create</button>
            </form>
            {setlist ? (
              <>
                {naming ? (
                  <form className="row bottom" onSubmit={(e) => { e.preventDefault(); nameSetlist(setlist, naming, e.target.elements.name.value.trim()); }}>
                    <label className="field grow">{naming === 'rename' ? `New name for “${setlist.name}”` : `Name for the copy of “${setlist.name}”`}
                      <input name="name" type="text" defaultValue={naming === 'rename' ? setlist.name : ''} autoFocus maxLength={120} placeholder="e.g. Sunday 19 October" />
                    </label>
                    <button type="submit" className="btn primary">{naming === 'rename' ? 'Save name' : 'Make the copy'}</button>
                    <button type="button" className="btn outline" onClick={() => setNaming(null)}>Cancel</button>
                  </form>
                ) : (
                  <div className="row bottom">
                    <label className="field grow">Setlist
                      <select value={setlist.name} onChange={(e) => setCurrent(e.target.value)}>
                        {data.setlists.map((s) => <option key={s.name} value={s.name}>{s.name} ({songsIn(s).length})</option>)}
                      </select>
                    </label>
                    <button type="button" className="btn outline" onClick={() => setNaming('rename')}><Icon name="edit" />Rename…</button>
                    <button type="button" className="btn outline" title="Start another setlist from this one" onClick={() => setNaming('copy')}><Icon name="duplicate" />Copy…</button>
                  </div>
                )}
                {setlist.songs.length
                  ? <SetlistSongs setlist={setlist} known={known} infos={infos} onChange={(names, extras) => saveSetlist(setlist.name, names, extras)} />
                  : <p className="empty">This setlist is empty. Add songs below, in the order you will play them.</p>}
                {setlist.songs.length > 0 && <p className="setlist-length">{setlistLength(setlist)}</p>}
                <AddSongs songs={data.songs} infos={infos} starred={starred} setlist={setlist} onAdd={(name) => addTo(setlist, name)} onAddItem={(name) => addItem(setlist, name)} />
                <div className="row end wrap">
                  <button type="button" className="btn danger" onClick={() => removeSetlist(setlist.name)}>Delete setlist</button>
                  <span className="grow" />
                  <button type="button" className="btn outline" disabled={!setlist.songs.length} title="Copy the order, keys and notes, to paste into a message" onClick={async () => { await writeClipboardText(setlistText(setlist, infos)); say(`Copied “${setlist.name}” as text. Paste it into a message.`); }}><Icon name="copy" />Copy as text</button>
                  <button type="button" className="btn outline" disabled={!songsIn(setlist).some((n) => known.has(n))} onClick={() => onSetlistPrint(setlist)}><Icon name="print" />Print setlist</button>
                  <button type="button" className="btn outline" disabled={!setlist.songs.length} title="A sheet with the order, keys, times and notes, to hand out" onClick={() => onOrderPrint(setlist, setlistText(setlist, infos))}><Icon name="list" />Print the order</button>
                  <button type="button" className="btn outline" disabled={!songsIn(setlist).some((n) => known.has(n))} onClick={() => onSetlistPdf(setlist)}><Icon name="pdf" />Save as one PDF</button>
                  <button type="button" className="btn primary" disabled={!songsIn(setlist).some((n) => known.has(n))} onClick={() => onPerform(setlist)}><Icon name="play" />Perform</button>
                </div>
              </>
            ) : <p className="empty">No setlists yet. Create one above, then add songs to it.</p>}
          </TabPanel>
        )}

        {tab === 'folder' && (
          <TabPanel prefix="library" id="folder" className="stack">
            <h3>Where songs are kept</h3>
            <p className="path">{info.dir}</p>
            <div className="row wrap">
              <button type="button" className="btn outline" onClick={() => library.reveal()}><Icon name="folder" />Open this folder</button>
              <button type="button" className="btn outline" onClick={() => setFolder(null)}>Choose a different folder…</button>
            </div>
            <p className="muted">Changing folder copies your songs and setlists into the new one. Nothing there is overwritten: if it already holds a different song of the same name, both are kept and you are told which.</p>

            <h3>Sync with a cloud drive</h3>
            {info.clouds.length ? (
              <>
                <p>Keeping the library inside a synced folder makes the same songs appear on every PC signed in to that account.</p>
                <div className="row wrap">
                  {info.clouds.map((cloud) => (
                    <button key={cloud.path} type="button" className="btn outline" onClick={() => setFolder(cloud.path)}>Keep library in {cloud.name}</button>
                  ))}
                </div>
              </>
            ) : <p>No OneDrive, Google Drive, Dropbox or iCloud folder was found on this PC. To use another location, choose a different folder above.</p>}
            <div className="note">
              <Icon name="alert" />
              <p><strong>If two PCs change the same song.</strong> On this PC, ChartShift never replaces a version it has not seen: it asks first, and anything it replaces is kept as a “conflict copy”. It cannot control the sync service itself. If two PCs both save before they have synced, the service decides which copy keeps the name and normally keeps the other as its own “conflicted copy”, which shows up here as a separate song.</p>
            </div>

            <h3>Move the library to another PC</h3>
            <p>Export packs every song and setlist into one zip file. Import adds the songs from such a file; nothing already here is overwritten.</p>
            <div className="row wrap">
              <button type="button" className="btn outline" onClick={exportAll}>Export library…</button>
              <button type="button" className="btn outline" onClick={importAll}>Import library…</button>
            </div>
          </TabPanel>
        )}
        <p className="modal-status" role="status" aria-live="polite">{message}</p>
      </div>
    </Modal>
  );
}

// Shown when saving would replace a version of the song this editor has not seen.
export function ConflictDialog({ conflict, onChoose, onClose }) {
  const changed = conflict.reason === 'changed';
  const when = new Date(conflict.modified).toLocaleString();
  return (
    <Modal title={changed ? 'This song was changed somewhere else' : 'That name is already used'} onClose={onClose}
      footer={<button type="button" className="btn outline" onClick={onClose}>Cancel, do not save yet</button>}>
      <div className="modal-body">
        {changed ? (
          <p>“{conflict.name}” was saved from somewhere else, most likely another PC sharing this library, on {when}. That was after you opened it here, so saving over it would lose those changes.</p>
        ) : (
          <p>The library already has a different song called “{conflict.name}” (last saved {when}).</p>
        )}
        <div className="choice-list">
          <button type="button" className="choice recommended" onClick={() => onChoose('copy')}>
            <strong>Save mine as a separate copy</strong>
            <span>{changed ? 'The other version keeps the song’s name. Both stay in the library.' : 'The existing song is not touched. Both stay in the library.'}</span>
          </button>
          <button type="button" className="choice" onClick={() => onChoose('replace')}>
            {changed ? (
              <>
                <strong>Save mine under this name</strong>
                <span>The other version is kept in the library as “{conflict.name} (conflict copy …)”.</span>
              </>
            ) : (
              <>
                <strong>Replace the existing song</strong>
                <span>The existing song leaves the library and goes to the Recycle Bin. It can be restored from there until the bin is emptied.</span>
              </>
            )}
          </button>
        </div>
        <p className="note">
          <Icon name={changed ? 'check' : 'alert'} />
          <span>{changed
            ? 'Either way both versions stay in the library, so nothing is lost. Open them later to compare, and delete the one you do not want.'
            : 'Saving a separate copy keeps both songs in the library. Replacing keeps only yours in the library; the old song is recoverable only from the Recycle Bin.'}</span>
        </p>
      </div>
    </Modal>
  );
}

const inches = (points) => Math.round((points / 72) * 100) / 100;
const PREVIEW_WIDTHS = [150, 220, 320, 460];

// One sheet of paper as it will come out of the printer.
function SheetPreview({ page, atlases, sheet, width, caption }) {
  const ref = useRef(null);
  useEffect(() => {
    const canvas = ref.current;
    const dpr = window.devicePixelRatio || 1;
    const perPoint = (width * dpr) / sheet.w;
    canvas.width = Math.round(sheet.w * perPoint);
    canvas.height = Math.round(sheet.h * perPoint);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const spot = placeOnSheet(page, sheet);
    // The same picture the printer gets, at preview resolution.
    const picture = renderPageCanvas(page, atlases, 72 * spot.scale * perPoint);
    ctx.imageSmoothingQuality = 'high';
    if (sheet.rotate) {
      ctx.translate((spot.x + spot.w) * perPoint, spot.y * perPoint);
      ctx.rotate(Math.PI / 2);
      ctx.drawImage(picture, 0, 0, spot.h * perPoint, spot.w * perPoint);
    } else {
      ctx.drawImage(picture, spot.x * perPoint, spot.y * perPoint, spot.w * perPoint, spot.h * perPoint);
    }
  }, [page, atlases, sheet.w, sheet.h, sheet.rotate, width]);
  return (
    <figure className="sheet-preview" style={{ width }}>
      <canvas ref={ref} role="img" aria-label={caption} style={{ width, height: (width * sheet.h) / sheet.w }} />
      <figcaption>{caption}</figcaption>
    </figure>
  );
}

/**
 * Print preview: shows every sheet as it will print and lets the paper be
 * chosen before the system print dialog opens. docs = [{ name?, pages, atlases }].
 */
export function PrintPreviewDialog({ docs, onPrint, onClose }) {
  const items = useMemo(() => docs.flatMap((doc) => doc.pages.map((page, i) => ({ page, atlases: doc.atlases, name: doc.name, number: i + 1 }))), [docs]);
  const pages = useMemo(() => items.map((item) => item.page), [items]);
  const sizes = pageSizes(pages);
  const mixed = sizes.length > 1;
  const start = useMemo(() => defaultChoice(pages), [pages]);
  const [mode, setMode] = useState(start.mode);
  const [paper, setPaper] = useState(() => nearestPaper(pages).id);
  const [zoom, setZoom] = useState(1);
  const group = useId();
  const choice = mode === 'paper' ? { mode, paper: PAPERS.find((p) => p.id === paper) } : { mode: 'own' };
  const plan = planPrint(pages, choice);
  const submit = (e) => { e.preventDefault(); onPrint(choice); };
  return (
    <Modal title="Print preview" onClose={onClose} preview>
      <form onSubmit={submit}>
        <div className="preview-layout">
          <div className="preview-options">
            <p className="fact"><strong>{plural(plan.length, 'sheet')}</strong></p>
            {mixed && (
              <div className="note">
                <Icon name="alert" />
                <div>
                  <p>These pages are different sizes:</p>
                  <ul className="sizes">
                    {sizes.map((s) => (
                      <li key={`${s.w}x${s.h}`}>{plural(s.count, 'page')}: {inches(s.w)} × {inches(s.h)} in ({s.w > s.h ? 'landscape' : 'portrait'})</li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
            <fieldset>
              <legend>Paper</legend>
              <label className="check">
                <input type="radio" name={group} checked={mode === 'own'} onChange={() => setMode('own')} />
                <span><strong>{mixed ? 'Each page at its own size' : `Same as the pages (${inches(sizes[0].w)} × ${inches(sizes[0].h)} in)`}</strong>
                  {mixed && <><br /><span className="muted">Needs a printer, or a PDF printer, that can switch paper size within one job.</span></>}</span>
              </label>
              <label className="check">
                <input type="radio" name={group} checked={mode === 'paper'} onChange={() => setMode('paper')} />
                <span><strong>Fit every page onto one paper size</strong><br /><span className="muted">Each page is scaled to fit and centred; landscape pages are turned sideways on the sheet.</span></span>
              </label>
              <label className="field indent">Paper size
                <select value={paper} onChange={(e) => setPaper(e.target.value)} disabled={mode !== 'paper'}>
                  {PAPERS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                </select>
              </label>
            </fieldset>
            <p className="muted">The preview shows what is sent to the printer. Section outlines and chord underlines are editing aids and do not print. Margins and scaling chosen in the printer’s own dialog can still change the result.</p>
          </div>
          <div className="preview-pane">
            <div className="preview-tools">
              <IconButton icon="zoomOut" label="Smaller preview" disabled={zoom === 0} onClick={() => setZoom(zoom - 1)} />
              <IconButton icon="zoomIn" label="Larger preview" disabled={zoom === PREVIEW_WIDTHS.length - 1} onClick={() => setZoom(zoom + 1)} />
            </div>
            <div className="preview-sheets" role="group" aria-label="Sheets as they will print" tabIndex={0}>
              {items.map((item, i) => (
                <SheetPreview key={`${item.page.id}-${i}`} page={item.page} atlases={item.atlases} sheet={plan[i]} width={PREVIEW_WIDTHS[zoom]}
                  caption={`Sheet ${i + 1} of ${items.length}: ${item.name ? `${item.name}, ` : ''}page ${item.number}. ${describeSheet(item.page, plan[i])}`} />
              ))}
            </div>
          </div>
        </div>
        <footer className="modal-foot">
          <button type="button" className="btn outline" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary"><Icon name="print" />Print…</button>
        </footer>
      </form>
    </Modal>
  );
}

// Starts a song from a blank page.
export function NewSongDialog({ onCreate, onClose }) {
  const [meta, setMeta] = useState({ title: '', artist: '', key: 'G', tempo: '', time: '4/4', capo: '' });
  const set = (name, value) => setMeta((old) => ({ ...old, [name]: value }));
  const id = useId();
  return (
    <Modal title="New song" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); onCreate(meta); }}>
        <div className="modal-body">
          <label className="field" htmlFor={`${id}-title`}>Title</label>
          <input id={`${id}-title`} type="text" value={meta.title} maxLength={120} placeholder="Untitled song" onChange={(e) => set('title', e.target.value)} />
          <div className="row bottom">
            <label className="field grow">Key
              <KeySelect value={meta.key} onChange={(v) => set('key', v)} />
            </label>
            <label className="field grow">Time
              <select value={meta.time} onChange={(e) => set('time', e.target.value)}>
                <option value="">Not set</option>
                {TIMES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </label>
            <label className="field grow">Tempo
              <input type="number" min="30" max="300" value={meta.tempo} placeholder="e.g. 90" onChange={(e) => set('tempo', e.target.value.slice(0, 3))} />
            </label>
          </div>
          <p className="muted">All of these can be changed later on the Write tab.</p>
        </div>
        <footer className="modal-foot">
          <button type="button" className="btn outline" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary">Start writing</button>
        </footer>
      </form>
    </Modal>
  );
}

// Something else is about to take the place of a song with unsaved changes.
export function UnsavedDialog({ name, onAnswer }) {
  return (
    <Modal title={`Save “${name}” first?`} onClose={() => onAnswer('cancel')}
      footer={(
        <>
          <button type="button" className="btn danger" onClick={() => onAnswer('discard')}>Don’t save</button>
          <span className="grow" />
          <button type="button" className="btn outline" onClick={() => onAnswer('cancel')}>Cancel</button>
          <button type="button" className="btn primary" onClick={() => onAnswer('save')}><Icon name="save" />Save</button>
        </>
      )}>
      <div className="modal-body"><p>It has changes that are not saved. If you don’t save them, they are lost.</p></div>
    </Modal>
  );
}

// ChartShift closed with work that was never saved. Escape keeps the work:
// throwing it away takes a deliberate choice.
export function RecoverDialog({ name, onAnswer }) {
  return (
    <Modal title="Bring back your unsaved work?" onClose={() => onAnswer(true)}
      footer={(
        <>
          <button type="button" className="btn danger" onClick={() => onAnswer(false)}>Throw it away</button>
          <span className="grow" />
          <button type="button" className="btn primary" onClick={() => onAnswer(true)}>Bring it back</button>
        </>
      )}>
      <div className="modal-body"><p>ChartShift closed before the changes to “{name}” were saved. They were kept.</p></div>
    </Modal>
  );
}
