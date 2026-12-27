// Perform mode: the song (or a whole setlist) filling the screen, for playing
// from. Pages turn with a pedal, the arrow keys, Space or a click; the key
// can be changed on the spot without touching the saved song.
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { createEditor } from './editor/store.js';
import { boundsOf, renderPageCanvas } from './lib/render.js';
import { keyName } from './lib/chords.js';
import { beatsPerBar, clampTempo, flatten, recallSetup, rememberSetup, scrollSpeed, songParts, tempoFromTaps, trimmed } from './lib/perform.js';
import { getPref, setPref } from './lib/prefs.js';
import { present } from './lib/platform.js';
import { Icon } from './icons.jsx';
import { IconButton } from './ui.jsx';
import { ChordShapes } from './ChordShapes.jsx';

const LAYOUTS = [
  { id: 'page', label: 'One page', icon: 'page' },
  { id: 'two', label: 'Two pages', icon: 'twoPages' },
  { id: 'scroll', label: 'Scroll', icon: 'scroll' },
];
const HIDE_AFTER_MS = 3200;
const MARK_MS = 1800;

// One page drawn to fit the space it is given. `mark` points out a part just jumped to.
function Sheet({ page, atlases, box, fitWidth, trim, label, mark, most = Infinity }) {
  const ref = useRef(null);
  const part = useMemo(() => (trim ? trimmed(page, boundsOf(page.pieces.filter((p) => !p.frame))) : { x: 0, y: 0, w: page.w, h: page.h }), [page, trim]);
  const zoom = Math.min(most, fitWidth ? Math.min(box.w / part.w, 3) : Math.min(box.w / part.w, box.h / part.h));
  const w = Math.max(1, Math.floor(part.w * zoom)), h = Math.max(1, Math.floor(part.h * zoom));
  useEffect(() => {
    const canvas = ref.current;
    const scale = zoom * (window.devicePixelRatio || 1);
    const whole = renderPageCanvas(page, atlases, 72 * scale);
    canvas.width = Math.max(1, Math.round(part.w * scale));
    canvas.height = Math.max(1, Math.round(part.h * scale));
    canvas.getContext('2d').drawImage(whole, -Math.round(part.x * scale), -Math.round(part.y * scale));
    whole.width = whole.height = 0; // hand the memory back at once
  }, [page, atlases, part, zoom]);
  return (
    <div className="perform-sheet" style={{ width: w, height: h }}>
      <canvas ref={ref} role="img" aria-label={label} style={{ width: w, height: h }} />
      {mark && <span className="part-mark" aria-hidden="true" style={{ left: Math.max(0, (mark.x - part.x) * zoom - 12), top: Math.max(0, (mark.y - part.y) * zoom - 2), height: 16 * zoom + 4 }} />}
    </div>
  );
}

// A steady beat: a row of lights, and a click if it is switched on.
function useMetronome({ running, tempo, beats, sound }) {
  const [beat, setBeat] = useState(-1);
  const audio = useRef(null);
  const soundOn = useRef(sound);
  soundOn.current = sound;
  useEffect(() => {
    if (!running) { setBeat(-1); return undefined; }
    const period = 60000 / tempo, start = performance.now();
    let timer, n = 0;
    const tick = () => {
      setBeat(n % beats);
      if (soundOn.current) {
        audio.current ||= new AudioContext();
        const ctx = audio.current, osc = ctx.createOscillator(), gain = ctx.createGain();
        osc.frequency.value = n % beats === 0 ? 1320 : 880;
        gain.gain.setValueAtTime(0.25, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.05);
        osc.connect(gain).connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.06);
      }
      n++;
      // Timed from the start, so small delays never add up.
      timer = setTimeout(tick, Math.max(0, start + n * period - performance.now()));
    };
    tick();
    return () => clearTimeout(timer);
  }, [running, tempo, beats]);
  useEffect(() => () => { audio.current?.close(); }, []);
  return beat;
}

// How this PC last played a song (tempo, capo, simpler chords) is kept under its library name.
const SETUPS = 'performSetups';

/** songs: [{ name, saved, pages, atlases, ids, write }], `saved` being its name in the library; title is the setlist's name, if it is one. */
export function PerformView({ title, songs, start = 0, onClose }) {
  const dialog = useRef(null);
  const stage = useRef(null);
  const [, redraw] = useReducer((n) => n + 1, 0);
  // Each song gets its own editor, so changing key here never reaches the saved song.
  // The key is the one the song was opened in, before any capo.
  const { editors, homeKeys, setups } = useMemo(() => {
    const made = songs.map((song) => {
      const ed = createEditor();
      ed.setDoc({ ...song, ids: { ...song.ids }, status: '' });
      const home = ed.songKey();
      const setup = recallSetup(getPref(SETUPS, {}), song.saved, home && keyName(home));
      if (song.write?.meta.capo) setup.capo = 0;
      if (setup.capo) ed.capo(setup.capo);
      if (setup.simple) ed.simplify();
      return { ed, home, setup };
    });
    return { editors: made.map((m) => m.ed), homeKeys: made.map((m) => m.home), setups: made.map((m) => m.setup) };
  }, [songs]);
  const startWith = (what) => () => Object.fromEntries(setups.map((s, i) => [i, s[what]]).filter(([, v]) => v));
  useEffect(() => { const off = editors.map((ed) => ed.subscribe(redraw)); return () => off.forEach((fn) => fn()); }, [editors]);

  const sheets = flatten(editors.map((ed) => ed.getState().pages.length));
  const [at, setAt] = useState(() => Math.max(0, sheets.findIndex((s) => s.song === start)));
  const [layout, setLayout] = useState(() => getPref('performLayout', 'page'));
  const [dark, setDark] = useState(() => getPref('performDark', false));
  const [trim, setTrim] = useState(() => getPref('performTrim', true));
  const [speed, setSpeed] = useState(() => getPref('performSpeed', 4));
  const [scrolling, setScrolling] = useState(false);
  const [open, setOpen] = useState(''); // 'songs' | 'parts' | 'chords': the list that is showing
  const [mark, setMark] = useState(null);
  const [beating, setBeating] = useState(false);
  const [sound, setSound] = useState(() => getPref('performClick', false));
  const [tempos, setTempos] = useState(startWith('tempo'));
  const [shifts, setShifts] = useState({});
  const [capos, setCapos] = useState(startWith('capo'));
  const [simples, setSimples] = useState(startWith('simple')); // the songs shown with plain chords
  const [box, setBox] = useState(null);
  const [awake, setAwake] = useState(true);
  const taps = useRef([]);

  const here = sheets[Math.min(at, sheets.length - 1)];
  const song = here.song;
  const ed = editors[song], st = ed.getState();
  const meta = st.write?.meta;
  const tempo = clampTempo(tempos[song] ?? (meta?.tempo || 90));
  const beats = beatsPerBar(meta?.time);
  const beat = useMetronome({ running: beating, tempo, beats, sound });
  const shift = shifts[song] || 0, capo = capos[song] || 0, simple = !!simples[song];
  // The key the band is in. With a capo on, the page shows the shapes to play instead.
  const key = homeKeys[song] && { ...homeKeys[song], index: (homeKeys[song].index + shift + 24) % 12 };
  const shapes = (fret) => keyName({ ...key, index: (key.index - fret + 12) % 12 });
  const parts = useMemo(() => songParts(st.pages), [st.pages]);
  const chordNames = useMemo(() => ed.chordNames(), [ed, st.pages]);

  useEffect(() => {
    const el = dialog.current, opener = document.activeElement;
    if (!el.open) el.showModal();
    stage.current.focus();
    present(true);
    return () => { present(false); el.close(); if (opener?.isConnected && opener !== document.body) opener.focus(); };
  }, []);

  useEffect(() => {
    const measure = () => setBox({ w: stage.current.clientWidth - 16, h: stage.current.clientHeight - 16 });
    measure();
    const watcher = new ResizeObserver(measure);
    watcher.observe(stage.current);
    return () => watcher.disconnect();
  }, []);

  // The controls step aside while playing, and come back at a touch.
  const hideTimer = useRef(0);
  const wake = useCallback(() => {
    setAwake(true);
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setAwake(false), HIDE_AFTER_MS);
  }, []);
  useEffect(() => { wake(); return () => clearTimeout(hideTimer.current); }, [wake]);

  const goSong = (n) => {
    if (n < 0 || n >= editors.length) return;
    setAt(sheets.findIndex((s) => s.song === n));
    setOpen('');
    setMark(null);
    stage.current.scrollTo({ top: 0 });
  };
  // Straight to a verse or the chorus, with a mark beside it for a moment.
  const goPart = (part) => {
    if (!part) return;
    const page = layout === 'two' ? part.page - (part.page % 2) : part.page;
    if (layout !== 'scroll') setAt(sheets.findIndex((s) => s.song === song) + page);
    setOpen('');
    setMark({ ...part });
  };
  useEffect(() => {
    if (!mark) return undefined;
    if (layout === 'scroll') stage.current.querySelector('.part-mark')?.scrollIntoView({ block: 'start', behavior: scrolling || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    const timer = setTimeout(() => setMark(null), MARK_MS);
    return () => clearTimeout(timer);
  }, [mark]); // eslint-disable-line react-hooks/exhaustive-deps
  const turn = (direction) => {
    if (layout === 'scroll') {
      const el = stage.current;
      const end = direction > 0 ? el.scrollTop + el.clientHeight >= el.scrollHeight - 4 : el.scrollTop <= 4;
      if (end) return goSong(song + direction);
      return el.scrollBy({ top: direction * el.clientHeight * 0.85, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }
    // Two at a time, but a new song always starts on the left.
    if (layout === 'two') {
      const last = sheets.findLastIndex((s) => s.song === song);
      if (direction > 0) return setAt(at + 2 <= last ? at + 2 : last + 1 < sheets.length ? last + 1 : at);
      const first = sheets.findIndex((s) => s.song === song);
      if (at - 2 >= first) return setAt(at - 2);
      if (at > first) return setAt(first);
      if (song === 0) return undefined;
      const prevFirst = sheets.findIndex((s) => s.song === song - 1), prevLast = first - 1;
      return setAt(prevLast - ((prevLast - prevFirst) % 2));
    }
    return setAt(Math.max(0, Math.min(sheets.length - 1, at + direction)));
  };

  const chooseLayout = (id) => { setLayout(id); setPref('performLayout', id); if (id !== 'scroll') setScrolling(false); };
  const toggleScroll = () => { if (layout !== 'scroll') chooseLayout('scroll'); setScrolling(!scrolling); };
  const changeSpeed = (d) => { const next = Math.max(1, Math.min(10, speed + d)); setSpeed(next); setPref('performSpeed', next); };
  const toggle = (value, set, pref) => () => { set(!value); if (pref) setPref(pref, !value); };
  const remember = (patch) => { if (songs[song].saved) setPref(SETUPS, rememberSetup(getPref(SETUPS, {}), songs[song].saved, patch)); };
  const setTempo = (n) => { setTempos({ ...tempos, [song]: clampTempo(n) }); remember({ tempo: clampTempo(n) }); };
  const tap = () => { taps.current = [...taps.current.slice(-12), performance.now()]; const found = tempoFromTaps(taps.current); if (found) setTempo(found); };
  // Always worked out from the song as it was opened, so nothing drifts.
  const play = (nextShift, nextCapo, nextSimple = simple) => {
    if (!key) return;
    if (nextCapo !== capo) remember({ capo: nextCapo, key: keyName(key) });
    if (nextSimple !== simple) remember({ simple: nextSimple });
    ed.setDoc({ ...songs[song], ids: { ...songs[song].ids }, status: '' });
    if (nextShift) ed.transpose(nextShift);
    if (nextCapo) ed.capo(nextCapo);
    if (nextSimple) ed.simplify();
    setSimples({ ...simples, [song]: nextSimple });
    setShifts({ ...shifts, [song]: nextShift });
    setCapos({ ...capos, [song]: nextCapo });
  };
  const transpose = (d) => play((shift + d) % 12, capo);

  useEffect(() => {
    if (!scrolling) return undefined;
    const el = stage.current;
    let last = performance.now(), left = el.scrollTop, raf;
    const step = (now) => {
      // Someone scrolled by hand: carry on from there.
      if (Math.abs(el.scrollTop - left) > 2) left = el.scrollTop;
      left += (scrollSpeed(speed) * Math.min(100, now - last)) / 1000;
      last = now;
      el.scrollTop = left;
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 1) { setScrolling(false); return; }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [scrolling, speed, song]);

  const onKeyDown = (e) => {
    e.stopPropagation();
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    const onButton = e.target.tagName === 'BUTTON';
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const act = {
      ArrowRight: () => turn(1), PageDown: () => turn(1), ArrowDown: () => turn(1), Enter: onButton ? null : () => turn(1), ' ': onButton ? null : () => turn(e.shiftKey ? -1 : 1),
      ArrowLeft: () => turn(-1), PageUp: () => turn(-1), ArrowUp: () => turn(-1),
      Home: () => goSong(0), End: () => goSong(editors.length - 1),
      n: () => goSong(song + 1), p: () => goSong(song - 1), m: () => setBeating(!beating), s: toggleScroll,
      d: toggle(dark, setDark, 'performDark'), '+': () => transpose(1), '=': () => transpose(1), '-': () => transpose(-1),
    }[k];
    if (act) { e.preventDefault(); act(); } else if (/^[1-9]$/.test(k) && parts[k - 1]) { e.preventDefault(); goPart(parts[k - 1]); }
  };

  const nameOf = (i) => songs[i].name || 'Untitled song';
  const pagesHere = st.pages.length;
  const second = layout === 'two' && sheets[at + 1]?.song === song ? sheets[at + 1] : null;
  const shown = layout === 'scroll' ? st.pages.map((_, page) => ({ song, page })) : [here, second].filter(Boolean);
  const cell = box && { w: layout === 'two' ? (box.w - 12) / 2 : box.w, h: box.h };
  const where = layout === 'scroll' ? '' : `Page ${here.page + 1}${second ? `–${second.page + 1}` : ''} of ${pagesHere}`;
  const lastOfSong = layout === 'scroll' || (second ? second.page : here.page) === pagesHere - 1;
  const upNext = lastOfSong && song + 1 < editors.length ? nameOf(song + 1) : '';

  return (
    <dialog ref={dialog} className={`perform${dark ? ' night' : ''}${awake || open ? '' : ' quiet'}`} aria-label={`Performing ${title || nameOf(0)}`}
      onCancel={(e) => { e.preventDefault(); if (open) setOpen(''); else onClose(); }} onKeyDown={onKeyDown} onPointerMove={wake} onFocus={wake}>
      <header className="perform-bar">
        <button type="button" className="btn" onClick={onClose} title="Leave Perform mode (Esc)"><Icon name="close" />Done</button>
        {editors.length > 1 && (
          <button type="button" className="btn" aria-expanded={open === 'songs'} aria-controls="perform-list" onClick={() => setOpen(open === 'songs' ? '' : 'songs')}><Icon name="list" />Songs</button>
        )}
        {parts.length > 1 && (
          <button type="button" className="btn" aria-expanded={open === 'parts'} aria-controls="perform-parts" title="Go to a verse or the chorus (keys 1 to 9)" onClick={() => setOpen(open === 'parts' ? '' : 'parts')}><Icon name="arrowDown" />Parts</button>
        )}
        {chordNames.length > 0 && (
          <button type="button" className="btn" aria-expanded={open === 'chords'} aria-controls="perform-chords" title="Finger shapes for this song's chords, and simpler chords" onClick={() => setOpen(open === 'chords' ? '' : 'chords')}><Icon name="music" />Chords</button>
        )}
        <div className="perform-title">
          <h2>{nameOf(song)}</h2>
          <span>{[editors.length > 1 && `${song + 1} of ${editors.length}`, where, songs[song].write?.meta.capo && `Capo ${songs[song].write.meta.capo}`].filter(Boolean).join(' · ')}</span>
          {songs[song].note && <span className="perform-note">{songs[song].note}</span>}
        </div>
        <div className="cluster" role="group" aria-label="Key">
          <IconButton icon="minus" label="Down a half step" hint="Down a half step (-)" disabled={!key} onClick={() => transpose(-1)} />
          <span className="perform-key" aria-live="polite" title="Changed here only: the saved song keeps its key">{key ? keyName(key) : '–'}{shift ? <small> ({shift > 0 ? '+' : ''}{shift})</small> : null}</span>
          <IconButton icon="plus" label="Up a half step" hint="Up a half step (+)" disabled={!key} onClick={() => transpose(1)} />
          {key && !songs[song].write?.meta.capo && (
            <select value={capo} aria-label="Capo" title="Shows the shapes to play with a capo on; the key stays the same. Remembered on this PC." onChange={(e) => play(shift, Number(e.target.value))}>
              <option value={0}>No capo</option>
              {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((fret) => <option key={fret} value={fret}>Capo {fret}: {shapes(fret)} shapes</option>)}
            </select>
          )}
        </div>
        <div className="cluster" role="group" aria-label="Metronome">
          <IconButton icon="metronome" label="Metronome" hint={beating ? 'Stop the beat (M)' : 'Start the beat (M)'} aria-pressed={beating} onClick={() => setBeating(!beating)} />
          <input type="number" min="30" max="300" aria-label="Tempo in beats a minute" value={tempo} onChange={(e) => { const n = Number(e.target.value); if (n >= 30 && n <= 300) setTempo(n); }} />
          <button type="button" className="btn" onClick={tap} title="Tap in time to set the tempo">Tap</button>
          <button type="button" className="btn" aria-pressed={sound} onClick={toggle(sound, setSound, 'performClick')} title="Play a click with the beat">Click</button>
        </div>
        <div className="cluster" role="group" aria-label="Auto-scroll">
          <IconButton icon={scrolling ? 'pause' : 'play'} label="Auto-scroll" hint={scrolling ? 'Pause scrolling (S)' : 'Scroll by itself (S)'} aria-pressed={scrolling} onClick={toggleScroll} />
          <IconButton icon="minus" label="Scroll slower" disabled={speed <= 1} onClick={() => changeSpeed(-1)} />
          <span className="perform-speed" aria-label={`Scroll speed ${speed} of 10`}>{speed}</span>
          <IconButton icon="plus" label="Scroll faster" disabled={speed >= 10} onClick={() => changeSpeed(1)} />
        </div>
        <div className="cluster" role="group" aria-label="Layout">
          {LAYOUTS.map((l) => <IconButton key={l.id} icon={l.icon} label={l.label} aria-pressed={layout === l.id} onClick={() => chooseLayout(l.id)} />)}
          <button type="button" className="btn" aria-pressed={trim} onClick={toggle(trim, setTrim, 'performTrim')} title="Leave out the empty margins, so the music is bigger">Trim</button>
          <IconButton icon={dark ? 'sun' : 'moon'} label="Dark pages" hint="White on black, for a dark room (D)" aria-pressed={dark} onClick={toggle(dark, setDark, 'performDark')} />
        </div>
      </header>

      {beating && (
        <div className="beat-lights" aria-hidden="true">
          {Array.from({ length: beats }, (_, i) => <span key={i} className={`${i === beat ? 'on' : ''}${i === 0 ? ' first' : ''}`} />)}
        </div>
      )}

      {open === 'songs' && (
        <nav id="perform-list" className="perform-list" aria-label={title || 'Songs'}>
          <h3>{title || 'Songs'}</h3>
          <ol>
            {songs.map((s, i) => (
              <li key={`${s.name}-${i}`}><button type="button" aria-current={i === song ? 'true' : undefined} onClick={() => { goSong(i); stage.current.focus(); }}><span>{i + 1}</span>{nameOf(i)}</button></li>
            ))}
          </ol>
        </nav>
      )}

      {open === 'parts' && (
        <nav id="perform-parts" className="perform-list" aria-label="Parts of the song">
          <h3>Parts of the song</h3>
          <ol>
            {parts.map((part, i) => (
              <li key={`${part.page}-${i}`}><button type="button" onClick={() => { goPart(part); stage.current.focus(); }}><span>{i + 1}</span>{part.label}{pagesHere > 1 && <small>page {part.page + 1}</small>}</button></li>
            ))}
          </ol>
        </nav>
      )}

      {open === 'chords' && (
        <section id="perform-chords" className="perform-list" aria-label="Chords in this song">
          <h3>Chords in this song</h3>
          <label className="check"><input type="checkbox" checked={simple} disabled={!key} onChange={(e) => play(shift, capo, e.target.checked)} />Simpler chords (C for Cmaj7, D for D/F#)</label>
          <ChordShapes names={chordNames} />
        </section>
      )}

      <div className={`perform-stage ${layout}${songs[song].item ? ' card' : ''}`} ref={stage} tabIndex={0} role="group" aria-label="The song. Space or the arrow keys turn the page."
        onClick={(e) => { if (open) return setOpen(''); if (layout === 'scroll') return undefined; const r = stage.current.getBoundingClientRect(); return turn(e.clientX < r.left + r.width / 3 ? -1 : 1); }}>
        {cell && shown.map((s) => (
          <Sheet key={`${s.song}-${s.page}`} page={st.pages[s.page]} atlases={ed.atlases} box={cell} fitWidth={layout === 'scroll'} trim={trim} mark={mark?.page === s.page ? mark : null} most={songs[s.song].item ? 4 : undefined}
            label={`${nameOf(s.song)}, page ${s.page + 1}`} />
        ))}
        {layout === 'scroll' && upNext && <button type="button" className="btn outline large" onClick={(e) => { e.stopPropagation(); goSong(song + 1); }}>Next: {upNext}</button>}
      </div>
      {upNext && layout !== 'scroll' && <p className="up-next"><span>Next</span> {upNext}</p>}
      <p className="sr-only" role="status">{nameOf(song)}{where ? `, ${where}` : ''}</p>
    </dialog>
  );
}
