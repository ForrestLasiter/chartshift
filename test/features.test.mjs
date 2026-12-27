// Quick edits, drawn marks, Perform mode's arithmetic, library search, and
// what setlists remember about their songs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { followers } from '../src/editor/quick.js';
import { INK_STYLES, inkPiece, simplify } from '../src/lib/ink.js';
import { validateSong } from '../src/lib/songSchema.js';
import { beatsPerBar, clampTempo, flatten, recallSetup, rememberSetup, songParts, tempoFromTaps, trimmed } from '../src/lib/perform.js';
import { wordsOnly } from '../src/lib/songtext.js';
import { allTags, describeSong, searchSongs, setlistLength, setlistText, songsIn, sortSongs } from '../src/lib/songInfo.js';
import { getPref } from '../src/lib/prefs.js';
import { findOnPages, pageWords, replaceInSong } from '../src/lib/pageWords.js';
import { bareChord, simplifyChord } from '../src/lib/chords.js';

const { parseSetlist, formatSetlist, fileFromArgs } = createRequire(import.meta.url)('../electron/safety.cjs');
const clip = (id, x, y, more = {}) => ({ id, kind: 'clip', x, y, w: 30, h: 10, ...more });

test('a longer word pushes along the rest of its line and the chords above it, and nothing else', () => {
  const box = { x: 100, y: 100, w: 30, h: 10 };
  const pieces = [
    clip(1, 60, 100), clip(2, 100, 100), clip(3, 135, 100), clip(4, 170, 101), // the line; 2 is the word itself
    clip(5, 400, 100), // another column
    clip(6, 60, 84, { chord: true }), clip(7, 140, 84, { chord: true }), // chords before and after
    clip(8, 140, 84), // not a chord
    clip(9, 140, 130), clip(10, 140, 130, { chord: true }), // the line below
  ];
  assert.deepEqual([...followers(pieces, box, 12, new Set([2]))].sort((a, b) => a - b), [3, 4, 7]);
  assert.equal(followers(pieces.slice(0, 2), box, 12, new Set([2])).size, 0);
});

test('a drawn stroke becomes a small piece that survives saving', () => {
  const stroke = Array.from({ length: 500 }, (_, i) => [100 + i * 0.4, 200]);
  assert.equal(simplify(stroke, 0.25).length, 2, 'a straight line needs two points');
  const ink = { id: 1, ...inkPiece(stroke, INK_STYLES.highlight) };
  assert.ok(ink.w > 199 && Math.abs(ink.h - 14) < 1e-9);
  const song = (piece) => ({ format: 'chartshift-song', version: 1, name: 'x', atlasCount: 0, ids: { piece: 5, group: 5, page: 2 }, pages: [{ id: 1, w: 612, h: 792, sections: [], pieces: [piece] }] });
  let saved;
  try { saved = validateSong(song(ink)); } catch (e) { assert.fail(e.message); }
  const back = saved.pages[0].pieces[0];
  assert.deepEqual([back.kind, back.points, back.color, back.width, back.marker], ['ink', ink.points, ink.color, 14, true]);
  for (const bad of [{ points: [0.1] }, { points: [5, 5] }, { points: 'x' }]) assert.throws(() => validateSong(song({ ...ink, ...bad })));
});

test('Perform mode: pages in order, beats, taps and trimming', () => {
  assert.deepEqual(flatten([2, 1]), [{ song: 0, page: 0 }, { song: 0, page: 1 }, { song: 1, page: 0 }]);
  assert.deepEqual(['4/4', '3/4', '6/8', '12/8', '', 'junk'].map(beatsPerBar), [4, 3, 2, 4, 4, 4]);
  assert.equal(tempoFromTaps([0, 500]), null);
  assert.equal(tempoFromTaps([0, 500, 1000, 1500]), 120);
  assert.equal(tempoFromTaps([0, 100, 200, 9000, 9750, 10500]), 80, 'a pause starts over');
  assert.deepEqual([clampTempo(5), clampTempo(999), clampTempo('x')], [30, 300, 90]);
  assert.deepEqual(trimmed({ w: 612, h: 792 }, { x: 72, y: 5, w: 400, h: 600 }), { x: 58, y: 0, w: 428, h: 619 });
  assert.deepEqual(trimmed({ w: 612, h: 792 }, null), { x: 0, y: 0, w: 612, h: 792 });
});

test('songs are found by title, writer and words, and sorted with favourites first', () => {
  const song = (name, modified) => ({ name, modified, size: 1 });
  const songs = [song('Song 10', 3), song('Song 2', 1), song('Grâce', 2)];
  const infos = new Map([
    ['Song 10', { key: 'G', artist: 'A. Writer', words: 'And I will always sing of Thee, O Lord' }],
    ['Song 2', { key: 'C', artist: '', words: '' }],
  ]);
  const found = (q) => searchSongs(songs, infos, q).map((r) => r.song.name);
  assert.deepEqual(found('grace'), ['Grâce']);
  assert.deepEqual(found('writer'), ['Song 10']);
  assert.deepEqual(found('SING OF THEE O'), ['Song 10']);
  assert.match(searchSongs(songs, infos, 'sing of thee')[0].found, /sing of Thee/);
  assert.deepEqual(found('nothing here'), []);
  const names = (by, stars) => sortSongs(searchSongs(songs, infos, ''), by, new Set(stars)).map((r) => r.song.name);
  assert.deepEqual(names('name', []), ['Grâce', 'Song 2', 'Song 10']);
  assert.deepEqual(names('recent', []), ['Song 10', 'Grâce', 'Song 2']);
  assert.deepEqual(names('key', ['Song 10']), ['Song 10', 'Song 2', 'Grâce']);
});

test('a song tells its key and words', () => {
  const write = { meta: { title: 'T', key: '', artist: 'Me', tempo: '90' }, text: '[G]Hello [C]there [D]my [G]friend' };
  const info = describeSong({ pages: [{ pieces: [] }], write });
  assert.deepEqual([info.key, info.artist, info.words, info.typed], ['G', 'Me', 'Hello there my friend', true]);
  const page = { pieces: [
    { kind: 'clip', x: 50, y: 20, w: 9, h: 9, t: 'light', tok: 2 }, { kind: 'clip', x: 60, y: 20, w: 9, h: 9, t: 'light', tok: 2 },
    { kind: 'clip', x: 10, y: 20, w: 9, h: 9, t: 'Morning', tok: 1 }, { kind: 'clip', x: 10, y: 5, w: 9, h: 9, t: 'G', tok: 3, chord: true },
  ] };
  assert.equal(describeSong({ pages: [page], write: null }).words, 'Morning light');
});

test('setlists keep a key and a note for each song, and stay readable as plain lists', () => {
  const text = formatSetlist(['A', 'B'], [{ shift: 2, note: 'softly' }, null]);
  assert.deepEqual(JSON.parse(text).songs, ['A', 'B'], 'older versions read this');
  assert.deepEqual(parseSetlist(text).extras, [{ shift: 2, note: 'softly' }, { shift: 0, note: '' }]);
  assert.deepEqual(parseSetlist(formatSetlist(['A'])), { songs: ['A'] });
  assert.deepEqual(parseSetlist(JSON.stringify({ songs: ['', 'B'], extras: [{ shift: 1 }, { shift: 3 }] })).extras, [{ shift: 3, note: '' }], 'extras stay with their song');
  assert.deepEqual(parseSetlist(JSON.stringify({ songs: ['A', 'B'], extras: [{ shift: 99, note: 5 }, { shift: -1 }] })).extras[0], { shift: 0, note: '' });
  assert.throws(() => formatSetlist('nope'), /too many/);
});

test('a choice that was never saved, or is damaged, falls back', () => {
  assert.equal(getPref('theme', 'system'), 'system');
});

test('text is found across words, letters and text boxes, but not across columns', () => {
  let id = 1;
  const word = (t, x, y, tok, more = {}) => [...t].map((_, i) => ({ id: id++, kind: 'clip', x: x + i * 6, y, w: 5, h: 10, t, tok, ...more }));
  const page = { pieces: [
    ...word('Amazing', 50, 100, 1), ...word('grâce', 100, 101, 2), ...word('how', 300, 100, 3),
    ...word('G', 50, 85, 4, { chord: 'G' }),
    { id: 900, kind: 'text', x: 50, y: 120, w: 100, h: 24, text: 'sweet the\nsound' },
  ] };
  const find = (q) => findOnPages([page], q).map((m) => m.words.map((w) => w.text).join(' '));
  assert.deepEqual(pageWords(page).map((w) => w.text), ['G', 'Amazing', 'grâce', 'how', 'sweet', 'the', 'sound']);
  assert.deepEqual(find('ING GRACE'), ['Amazing grâce']);
  assert.deepEqual(find('grace how'), [], 'another column');
  assert.deepEqual(find('sweet the'), ['sweet the']);
  assert.deepEqual(find('s'), ['sweet', 'sound']);
  assert.deepEqual(find(' '), []);
  assert.equal(findOnPages([page], 'amazing')[0].ids.length, 7);
});

test('replacing words in a typed song keeps its chords', () => {
  assert.deepEqual(replaceInSong('[G]Lead me a[D]way and away', 'away', 'home'), { text: '[G]Lead me [D]home and home', count: 2 });
  assert.deepEqual(replaceInSong('[G]Go [Am]a', 'a', 'x'), { text: '[G]Go [Am]x', count: 1 }, 'chord names are left alone');
  assert.deepEqual(replaceInSong('a.b (x)', '.b (', '$&'), { text: 'a$&x)', count: 1 }, 'nothing is treated as a pattern');
  assert.deepEqual(replaceInSong('same', ' ', 'x'), { text: 'same', count: 0 });
});

test('a file opened from Explorer is found on the command line, and nothing else is', () => {
  const abs = process.platform === 'win32' ? 'C:\\Songs\\' : '/songs/';
  assert.equal(fileFromArgs(['app.exe', '--flag', `${abs}My Song.CHARTSHIFT`]), `${abs}My Song.CHARTSHIFT`);
  assert.equal(fileFromArgs(['app.exe', `${abs}run.exe`, 'relative.pdf', `--x=${abs}a.pdf`]), null);
  assert.equal(fileFromArgs([`${abs}self.pdf`]), null);
  assert.equal(fileFromArgs(undefined), null);
});

test('the words of a song, without chords, tab or parts that are only played', () => {
  const song = ['[Intro]', '[G] [C] | [D]', '', 'Verse 1', '[G]Morn[C]ing  has [D/F#]broken', '(softly)', '', 'Chorus', '', '{start_of_tab: Riff}', 'e|--3--|', '{end_of_tab}', 'Bridge', '[1]Sing', '[Chorus] x2'].join('\n');
  assert.equal(wordsOnly(song), 'Verse 1\nMorning has broken\n(softly)\n\nChorus\n\nBridge\nSing\n\nChorus');
  assert.equal(wordsOnly('[G] [C]\n[D]'), '');
  // As read from a chart: playing facts, plain tab, and a gap after every line.
  assert.equal(wordsOnly('Key of G - for guitar\nCapo: 2\n\nVerse 1\n[G]One\n\n[C]Two\n\nVerse 2\nThree\nFour\n\nIntro\ne|---0---0--|\nB|-1--1h3--|'), 'Verse 1\nOne\nTwo\n\nVerse 2\nThree\nFour');
  assert.equal(wordsOnly('Key of David, open the door\nTempo of my heart'), 'Key of David, open the door\nTempo of my heart');
  assert.equal(wordsOnly('No chords\n\n\nat all'), 'No chords\n\nat all');
});

test('the parts of a song, down each column in turn, each listed once', () => {
  const text = (id, words, x, y, section) => ({ id, kind: 'text', text: words, x, y, w: 60, h: 14, ...(section ? { section } : null) });
  const headings = { w: 600, h: 800, sections: [], pieces: [text(1, 'Bridge', 320, 100), text(2, 'Verse 1', 50, 100), text(3, 'Chorus', 50, 400), text(4, 'Just some words', 50, 120)] };
  assert.deepEqual(songParts([headings]).map((p) => p.label), ['Verse 1', 'Chorus', 'Bridge']);
  const one = { w: 600, h: 800, sections: [{ id: 7, label: 'Tag' }], pieces: [text(1, 'Tag', 50, 90, 7)] };
  assert.deepEqual(songParts([one, one, headings]).map((p) => [p.page, p.label]), [[0, 'Tag'], [2, 'Verse 1'], [2, 'Chorus'], [2, 'Bridge']]);
  assert.deepEqual(songParts([{ w: 1, h: 1, pieces: [] }]), []);
});

test('a setlist as text gives the order, the keys it is played in and the notes', () => {
  const infos = new Map([['A', { key: 'G' }], ['B', { key: 'Em' }]]);
  assert.equal(setlistText({ name: 'Sunday', songs: ['A', 'B', 'C'], extras: [{ shift: 2, note: 'softly' }, { shift: -5, note: '' }, null] }, infos), 'Sunday\n\n1. A (A) - softly\n2. B (Bm)\n3. C');
  assert.equal(setlistText({ name: 'S', songs: ['A'] }), 'S\n\n1. A');
});

test('a setlist can hold parts of the service that are not songs, and times', () => {
  const extras = [{ item: true, shift: 3, minutes: 5 }, { minutes: 4.5 }, { minutes: 58 }, { minutes: 999, item: 'yes' }];
  const set = { name: 'S', ...parseSetlist(formatSetlist(['Prayer', 'A', 'B', 'C'], extras)) };
  assert.deepEqual(set.extras, [{ shift: 0, note: '', item: true, minutes: 5 }, { shift: 0, note: '' }, { shift: 0, note: '', minutes: 58 }, { shift: 0, note: '' }]);
  assert.deepEqual(songsIn(set), ['A', 'B', 'C']);
  assert.equal(setlistLength(set), '3 songs · about 1 hour 3 minutes, with 2 not timed');
  assert.equal(setlistLength({ songs: ['A'] }), '1 song');
  assert.equal(setlistLength({ songs: ['A'], extras: [{ minutes: 60 }] }), '1 song · about 1 hour');
  assert.equal(setlistText(set, new Map([['Prayer', { key: 'G' }], ['A', { key: 'G' }]])), 'S\n\n1. Prayer, 5 min\n2. A (G)\n3. B, 58 min\n4. C');
});

test('Perform mode remembers how a song was played', () => {
  let all = rememberSetup({}, 'A', { tempo: 72 });
  all = rememberSetup(all, 'A', { capo: 2, key: 'G' });
  all = rememberSetup(all, 'A', { capo: 3, key: 'Bb' });
  all = rememberSetup(all, 'A', { simple: true });
  assert.deepEqual(recallSetup(all, 'A', 'G'), { tempo: 72, simple: true, capo: 2 });
  assert.equal(recallSetup(all, 'A', 'D').capo, 0, 'another key wants another capo');
  assert.deepEqual(recallSetup(all, 'constructor', 'G'), { tempo: null, simple: false, capo: 0 });
  assert.deepEqual(recallSetup({ A: { tempo: 'x', capos: { G: 99 } } }, 'A', 'G'), { tempo: null, simple: false, capo: 0 });
  const once = rememberSetup({}, 'B', { capo: 1, key: 'G' });
  assert.deepEqual(rememberSetup(once, 'B', { capo: 0, key: 'G' }), {}, 'nothing left to remember');
});

test('chords are brought down to the plain chord underneath', () => {
  const plain = { Cmaj7: 'C', CM7: 'C', C7: 'C', C9: 'C', 'C6/9': 'C', Cadd9: 'C', Csus4: 'C', 'D/F#': 'D', Am7: 'Am', 'Am7/G': 'Am', Amin: 'Am', 'A-7': 'Am', Bdim7: 'Bdim', Bm7b5: 'Bdim', 'C+': 'Caug', E5: 'E5', 'F#m7': 'F#m', Bb: 'Bb', '(G7)': '(G)', Hello: 'Hello', 'N.C.': 'N.C.' };
  assert.deepEqual(Object.fromEntries(Object.keys(plain).map((c) => [c, simplifyChord(c)])), plain);
  assert.equal(bareChord('(G/B),'), 'G/B');
  assert.equal(bareChord('word'), null);
});

test('tags are counted, and searching finds them', () => {
  const songs = [{ name: 'Silent Night', tags: ['Christmas', 'slow'] }, { name: 'Joy', tags: ['Christmas'] }, { name: 'Plain' }];
  assert.deepEqual(allTags(songs), [['Christmas', 2], ['slow', 1]]);
  assert.deepEqual(searchSongs(songs, new Map(), 'christmas').map((r) => r.song.name), ['Silent Night', 'Joy']);
});
