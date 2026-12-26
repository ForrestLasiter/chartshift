// The start screen: ways to begin, recent songs as little pages, and the
// setlists, ready to play from.
import { useEffect, useRef, useState } from 'react';
import { loadProject } from './lib/project.js';
import { renderPageCanvas } from './lib/render.js';
import { describeSong } from './lib/songInfo.js';
import { library } from './lib/platform.js';
import { Icon, Logo } from './icons.jsx';

const RECENT = 8;
const THUMB_DPI = 34;
// Pictures already drawn, by song and version, so coming back here is instant.
const drawn = new Map();

async function picture(song) {
  const id = `${song.name}|${song.modified}`;
  if (!drawn.has(id)) {
    const doc = await loadProject((await library.read(song.name)).data);
    const canvas = renderPageCanvas(doc.pages[0], doc.atlases, THUMB_DPI * Math.ceil(window.devicePixelRatio || 1));
    const { key, pages } = describeSong(doc);
    drawn.set(id, { url: canvas.toDataURL('image/png'), key, pages });
    if (drawn.size > 40) drawn.delete(drawn.keys().next().value);
  }
  return drawn.get(id);
}

const ACTIONS = [
  { id: 'open', icon: 'folder', title: 'Open a chart', text: 'A PDF, scan, photo or ChordPro file', keys: 'Ctrl+O' },
  { id: 'write', icon: 'edit', title: 'Write a new song', text: 'Type words and chords on a blank page', keys: 'Ctrl+N' },
  { id: 'hymns', icon: 'search', title: 'Find a hymn', text: '560+ free hymns, by title or number', keys: 'Ctrl+H' },
  { id: 'library', icon: 'library', title: 'Song library', text: 'Everything you have saved', keys: 'Ctrl+L' },
];

function RecentSong({ song, onOpen }) {
  const [info, setInfo] = useState(() => drawn.get(`${song.name}|${song.modified}`) || null);
  useEffect(() => {
    let off = false;
    // One after another, after the screen has settled.
    queue = queue.then(() => (off ? null : picture(song))).then((found) => { if (!off && found) setInfo(found); }, () => {});
    return () => { off = true; };
  }, [song]);
  return (
    <li>
      <button type="button" className="song-card" onClick={() => onOpen(song.name)} aria-label={`Open ${song.name}`}>
        <span className="thumb">{info ? <img src={info.url} alt="" /> : <Icon name="music" size={28} />}</span>
        <span className="name">{song.name}</span>
        <span className="when">{[info?.key && `Key of ${info.key}`, new Date(song.modified).toLocaleDateString()].filter(Boolean).join(' · ')}</span>
      </button>
    </li>
  );
}
let queue = Promise.resolve();

export function HomeView({ refresh, onAction, onOpenSong, onSample, onPerform }) {
  const [data, setData] = useState({ songs: [], setlists: [], loaded: false });
  const heading = useRef(null);
  useEffect(() => {
    let off = false;
    library.list().then(({ songs, setlists }) => { if (!off) setData({ songs, setlists, loaded: true }); }, () => { if (!off) setData((d) => ({ ...d, loaded: true })); });
    return () => { off = true; };
  }, [refresh]);
  const recent = data.songs.slice().sort((a, b) => b.modified - a.modified).slice(0, RECENT);
  const setlists = data.setlists.filter((s) => s.songs.length).slice(0, 6);
  return (
    <div className="home">
      <div className="home-head">
        <Logo size={52} />
        <div>
          <h1 ref={heading}>ChartShift</h1>
          <p>Move it, change the key, print it or play from it.</p>
        </div>
      </div>
      <ul className="home-actions">
        {ACTIONS.map((a, i) => (
          <li key={a.id}>
            <button type="button" className={`action-card${i === 0 ? ' main' : ''}`} onClick={() => onAction(a.id)}>
              <span className="action-icon"><Icon name={a.icon} size={22} /></span>
              <strong>{a.title}</strong>
              <span>{a.text}</span>
              <kbd>{a.keys}</kbd>
            </button>
          </li>
        ))}
      </ul>
      <p className="home-drop"><Icon name="update" />Or drop a file anywhere in this window. You can also paste a song copied from a website (Ctrl+V).</p>

      {setlists.length > 0 && (
        <section aria-labelledby="home-setlists">
          <h2 id="home-setlists">Setlists</h2>
          <ul className="setlist-cards">
            {setlists.map((s) => (
              <li key={s.name}>
                <button type="button" className="setlist-card" onClick={() => onPerform(s)} aria-label={`Perform setlist ${s.name}, ${s.songs.length} songs`}>
                  <span className="play"><Icon name="play" /></span>
                  <span><strong>{s.name}</strong><br /><span className="when">{s.songs.length} song{s.songs.length === 1 ? '' : 's'}: {s.songs.slice(0, 3).join(', ')}{s.songs.length > 3 ? '…' : ''}</span></span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="home-recent">
        <h2 id="home-recent">Recent songs</h2>
        {recent.length ? <ul className="recent">{recent.map((song) => <RecentSong key={`${song.name}|${song.modified}`} song={song} onOpen={onOpenSong} />)}</ul>
          : data.loaded && <p className="empty">Songs you save to the library will appear here.</p>}
      </section>
      <p className="home-foot">New here?<button type="button" className="btn link" onClick={onSample}>Try the sample chart</button></p>
    </div>
  );
}
