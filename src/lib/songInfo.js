// What the library can say about a song without opening it in the editor: its
// key, who wrote it, how many pages, and its words (so songs can be found by a
// line you remember). Read once per saved version, in the background.
import JSZip from 'jszip';
import { LIMITS, checkSongEntries, validateSong } from './songSchema.js';
import { chordsUsedAll } from './songtext.js';
import { keyFromNames, keyName, parseKey } from './chords.js';

const STORE = 'chartshift.songinfo';
const MAX_WORDS = 3000;

/** Facts from a checked song: { key, artist, tempo, pages, typed, words }. */
export function describeSong({ pages, write }) {
  let names = [], words = '';
  if (write) {
    names = chordsUsedAll(write.text);
    words = write.text.replace(/\[[^\]\n]*\]/g, '').replace(/\{[^}\n]*\}/g, '');
  } else {
    const found = [], seen = new Set();
    pages.forEach((page, n) => {
      for (const p of page.pieces) {
        const text = p.kind === 'text' ? p.text : p.t;
        if (!text || (p.tok != null && seen.has(p.tok))) continue;
        if (p.tok != null) seen.add(p.tok);
        found.push({ n, x: p.x, y: p.kind === 'text' ? p.y : p.y + p.h, text: p.kind === 'text' ? text : typeof p.chord === 'string' ? p.chord : text, chord: !!p.chord });
      }
    });
    found.sort((a, b) => a.n - b.n || (Math.abs(a.y - b.y) > 5 ? a.y - b.y : a.x - b.x));
    names = found.filter((f) => f.chord).map((f) => f.text);
    words = found.filter((f) => !f.chord).map((f) => f.text).join(' ');
  }
  const key = (write && parseKey(write.meta.key)) || keyFromNames(names);
  return {
    key: key ? keyName(key) : '', artist: write?.meta.artist || '', tempo: write?.meta.tempo || '', pages: pages.length, typed: !!write,
    words: words.replace(/\s+/g, ' ').trim().slice(0, MAX_WORDS),
  };
}

async function readInfo(data) {
  const zip = await JSZip.loadAsync(data);
  checkSongEntries(Object.values(zip.files).filter((f) => !f.dir).map((f) => ({ name: f.name, size: f._data?.uncompressedSize ?? 0 })));
  const text = await zip.file('song.json').async('string');
  if (text.length > LIMITS.jsonBytes) throw new Error('too large');
  return describeSong(validateSong(JSON.parse(text)));
}

/** A setlist as plain text, to paste into a message: the order, keys and notes. */
export function setlistText({ name, songs, extras }, infos = new Map()) {
  const lines = songs.map((song, i) => {
    const { shift = 0, note = '', item, minutes } = extras?.[i] || {};
    const key = item ? null : parseKey(infos.get(song)?.key || '');
    const plays = key ? keyName({ ...key, index: (key.index + shift + 24) % 12 }) : '';
    return `${i + 1}. ${song}${plays ? ` (${plays})` : ''}${minutes ? `, ${minutes} min` : ''}${note ? ` - ${note}` : ''}`;
  });
  return [name, '', ...lines].join('\n');
}

/** The names in a setlist that are songs, leaving out Prayer, Sermon and the like. */
export const songsIn = ({ songs, extras }) => songs.filter((_, i) => !extras?.[i]?.item);

/** "5 songs · about 43 minutes, with 2 not timed": how long a setlist runs. */
export function setlistLength(setlist) {
  const count = songsIn(setlist).length;
  const times = setlist.songs.map((_, i) => setlist.extras?.[i]?.minutes || 0);
  const total = times.reduce((a, b) => a + b, 0), untimed = times.filter((n) => !n).length;
  const hours = Math.floor(total / 60), rest = total % 60;
  const said = [hours && `${hours} hour${hours === 1 ? '' : 's'}`, (rest || !hours) && `${rest} minute${rest === 1 ? '' : 's'}`].filter(Boolean).join(' ');
  return `${count} song${count === 1 ? '' : 's'}${total ? ` · about ${said}${untimed ? `, with ${untimed} not timed` : ''}` : ''}`;
}

const idOf = (song) => `${song.name}|${song.modified}|${song.size}`;

/**
 * Looks up every song, using what was remembered from last time, and calls
 * `onInfo(Map(name -> info))` as more are read. Returns a function that stops it.
 */
export function gatherInfo(songs, library, onInfo) {
  let stopped = false;
  let kept = {};
  try { kept = JSON.parse(localStorage.getItem(STORE)) || {}; } catch { /* start afresh */ }
  const known = new Map(), next = {};
  for (const song of songs) {
    const info = kept[idOf(song)];
    if (info) { known.set(song.name, info); next[idOf(song)] = info; }
  }
  onInfo(new Map(known));
  (async () => {
    let fresh = 0;
    for (const song of songs) {
      if (stopped) break;
      if (known.has(song.name)) continue;
      let info;
      try { info = await readInfo((await library.read(song.name)).data); } catch { info = { key: '', artist: '', tempo: '', pages: 0, typed: false, words: '', unreadable: true }; }
      if (stopped) break;
      known.set(song.name, info);
      next[idOf(song)] = info;
      if (++fresh % 10 === 0) onInfo(new Map(known));
    }
    if (!stopped && fresh) onInfo(new Map(known));
    try { localStorage.setItem(STORE, JSON.stringify(next)); } catch { /* too much to keep: it is read again next time */ }
  })();
  return () => { stopped = true; };
}

const plain = (text) => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’']/g, '').replace(/[^\p{L}\p{N}#]+/gu, ' ').trim();

/**
 * Songs matching a search by title, writer, or words. Returns
 * [{ song, info, found }] where `found` is the line of words that matched.
 */
export function searchSongs(songs, infos, query) {
  const wanted = plain(query);
  const out = [];
  for (const song of songs) {
    const info = infos.get(song.name);
    if (!wanted || plain(`${song.name} ${info?.artist || ''} ${(song.tags || []).join(' ')}`).includes(wanted)) { out.push({ song, info, found: '', rank: 0 }); continue; }
    if (wanted.length < 3 || !info?.words) continue;
    const words = info.words.split(' '), flat = words.map(plain);
    const text = flat.join(' ');
    const spot = text.indexOf(wanted);
    if (spot < 0) continue;
    const from = Math.max(0, text.slice(0, spot).split(' ').length - 3);
    out.push({ song, info, found: `…${words.slice(from, from + 10).join(' ')}…`, rank: 1 });
  }
  return out.sort((a, b) => a.rank - b.rank);
}

/** Every tag in use, in order, with how many songs have it: [[tag, count]]. */
export function allTags(songs) {
  const count = new Map();
  for (const song of songs) for (const tag of song.tags || []) count.set(tag, (count.get(tag) || 0) + 1);
  return [...count].sort(([a], [b]) => a.localeCompare(b));
}

export const SORTS = { name: 'Name', recent: 'Last saved', key: 'Key' };

export function sortSongs(rows, by, favourites = new Set()) {
  const compare = {
    name: (a, b) => a.song.name.localeCompare(b.song.name, undefined, { numeric: true }),
    recent: (a, b) => b.song.modified - a.song.modified,
    key: (a, b) => !a.info?.key - !b.info?.key || (a.info?.key || '').localeCompare(b.info?.key || '') || a.song.name.localeCompare(b.song.name),
  }[by];
  const star = (row) => (favourites.has(row.song.name) ? 0 : 1);
  return rows.slice().sort((a, b) => a.rank - b.rank || star(a) - star(b) || compare(a, b));
}
