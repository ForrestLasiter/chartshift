// Transposing must change every chord, the way another app does. Each chart
// in test/fixtures/transposed is transposed through every route a song takes
// in ChartShift (typed, pasted, and opened from a PDF or scan) and compared
// chord for chord with the expected file. See that folder's README.
import './helpers/fakeCanvas.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isChord, keyFromNames, noteName, parseChord, prefersFlats, transposeChord } from '../src/lib/chords.js';
import { chordsUsedAll, transposeText } from '../src/lib/songtext.js';
import { chordsOverWordsToChordPro, isChordRow, pastedSongText } from '../src/lib/pasteText.js';
import { createEditor } from '../src/editor/store.js';
import { newWrite } from '../src/editor/writing.js';

const folder = new URL('./fixtures/transposed/', import.meta.url);
const charts = fs.readdirSync(folder).filter((f) => /\.(up|down)\d+\.txt$/.test(f)).map((file) => {
  const [, name, way, n] = /^(.*)\.(up|down)(\d+)\.txt$/.exec(file);
  return {
    name, semitones: (way === 'up' ? 1 : -1) * Number(n),
    original: fs.readFileSync(new URL(file, folder), 'utf8'),
    expected: fs.readFileSync(new URL(file.replace(/\.txt$/, '.expected.txt'), folder), 'utf8'),
  };
});

// The chords of a chart in Ultimate Guitar layout, in reading order.
const chordsOfLayout = (text) => text.replace(/\r/g, '').split('\n').filter(isChordRow).flatMap((line) => line.trim().split(/\s+/)).filter(isChord);
// The key a chart ends up in, which decides sharps or flats.
const spellingFor = (chords, semitones) => {
  const key = keyFromNames(chords);
  return prefersFlats({ index: (key.index + semitones + 120) % 12, minor: key.minor });
};

test('there are charts to check', () => assert.ok(charts.length >= 3));

test('chord names that other apps write are all understood', () => {
  for (const name of ['C', 'Cm', 'C7', 'Cmaj7', 'CMaj7', 'CM7', 'Cma7', 'Cm7b5', 'Cm7(b5)', 'Cø7', 'C°7', 'Cdim7', 'Caug', 'C+', 'Csus', 'Csus2', 'Csus4',
    'C7sus4', 'C2', 'C5', 'C6', 'C6/9', 'C69', 'C9', 'C11', 'C13', 'Cadd9', 'C(add9)', 'Cm(maj7)', 'C7#9', 'C7b9', 'C7alt', 'Cno3', 'C/E', 'C6/9/E',
    'Cadd9/E', 'Bb', 'Bbmaj7', 'F#m7', 'C#m7', 'Ebsus2', 'D/F#', 'Gsus4/D', 'A♭', 'F♯m', '(G)', '[C]', 'C|']) {
    assert.ok(isChord(name), name);
  }
  for (const word of ['Amazing', 'And', 'Be', 'Ad', 'Bad', 'Add', 'Each', 'Grace', 'I', 'Ma', 'Dad']) assert.ok(!isChord(word), word);
});

test('single chords transpose as written by hand', () => {
  const cases = [
    ['C/E', 2, false, 'D/F#'], ['Bbmaj7', 3, true, 'Dbmaj7'], ['C6/9', 2, false, 'D6/9'], ['F#m7b5', -1, false, 'Fm7b5'],
    ['G7sus4', -2, true, 'F7sus4'], ['Am/G', 5, false, 'Dm/C'], ['Eb', 1, false, 'E'], ['CMaj7', 7, false, 'GMaj7'],
    ['Cadd9/E', -1, false, 'Badd9/D#'], ['(G)', 2, false, '(A)'], ['C7alt', 4, false, 'E7alt'], ['D/F#', -2, true, 'C/E'],
  ];
  for (const [from, n, flats, to] of cases) assert.equal(transposeChord(from, n, flats), to, `${from} ${n > 0 ? '+' : ''}${n}`);
});

test('every chord transposes there and back to itself, in all twelve keys', () => {
  const all = charts.flatMap((c) => chordsOfLayout(c.original));
  for (const chord of all) {
    for (let n = -11; n <= 11; n++) {
      const there = transposeChord(chord, n, false);
      const back = transposeChord(there, -n, false);
      const same = (a, b) => { const x = parseChord(a), y = parseChord(b); return transposeChord(x.root, 0, false) === transposeChord(y.root, 0, false) && x.quality === y.quality && (x.bass ? transposeChord(x.bass, 0, false) : null) === (y.bass ? transposeChord(y.bass, 0, false) : null); };
      assert.ok(same(back, chord), `${chord} → ${there} → ${back}`);
    }
  }
});

for (const chart of charts) {
  const want = chordsOfLayout(chart.expected);
  const flats = spellingFor(chordsOfLayout(chart.original), chart.semitones);

  test(`${chart.name}: as a typed song, every chord matches the other app`, () => {
    const song = chordsOverWordsToChordPro(chart.original);
    const got = chordsUsedAll(transposeText(song, chart.semitones, flats));
    assert.deepEqual(got, want);
  });

  test(`${chart.name}: transposed in the editor, with Undo putting it back`, () => {
    const ed = createEditor();
    const text = pastedSongText(chart.original);
    ed.startWriting(newWrite({}, text), { name: chart.name });
    ed.transpose(chart.semitones);
    assert.deepEqual(chordsUsedAll(ed.getState().write.text), want);
    assert.match(ed.getState().status, /^Transposed/);
    ed.undo();
    assert.equal(ed.getState().write.text, text, 'Undo brings the original chords back');
    assert.match(ed.getState().status, /^Undone: Transposed/);
    ed.redo();
    assert.deepEqual(chordsUsedAll(ed.getState().write.text), want, 'Redo transposes again');
  });

  test(`${chart.name}: as a chart from a PDF or scan, no chord is skipped`, () => {
    // Each word of the chart becomes a piece with its recognised text, as a
    // PDF's own text or a scan's OCR gives them. Chords are not marked
    // beforehand: transposing finds them, as it must for charts read before
    // this version understood every chord spelling.
    const ids = { piece: 1, group: 1, page: 1 };
    const pieces = [];
    chart.original.replace(/\r/g, '').split('\n').forEach((line, row) => {
      for (const m of line.matchAll(/\S+/g)) {
        const tok = ids.group++;
        pieces.push({ id: ids.piece++, kind: 'clip', x: 40 + m.index * 6, y: 40 + row * 14, w: m[0].length * 6 - 1, h: 9, atlas: 0, sx: 0, sy: 0, sw: 1, sh: 1,
          word: tok, line: 1000 + row, block: 1, t: m[0], tok });
      }
    });
    const ed = createEditor();
    ed.setDoc({ pages: [{ id: ids.page++, w: 612, h: 792, pieces, sections: [] }], atlases: [], ids, name: chart.name, status: '' });
    ed.transpose(chart.semitones);
    const typed = ed.getState().pages[0].pieces.filter((p) => p.kind === 'text' && p.chord)
      .sort((a, b) => (Math.abs(a.y - b.y) > 3 ? a.y - b.y : a.x - b.x)).map((p) => p.text);
    assert.deepEqual(typed, want, ed.getState().status);
    assert.ok(!ed.getState().pages[0].pieces.some((p) => p.kind === 'clip' && p.chord), 'no chord was left as it was');
  });
}

test('a chord that cannot be read is reported, not skipped silently', () => {
  const ids = { piece: 1, group: 1, page: 1 };
  const piece = (t, x, chord) => ({ id: ids.piece++, kind: 'clip', x, y: 40, w: 10, h: 9, atlas: 0, sx: 0, sy: 0, sw: 1, sh: 1, word: ids.group, line: 1, block: 1, t, tok: ids.group++, ...(chord ? { chord } : {}) });
  const ed = createEditor();
  ed.setDoc({ pages: [{ id: 1, w: 612, h: 792, pieces: [piece('G', 40, 'G'), piece('?', 100, '?'), piece('D', 160, 'D')], sections: [] }], atlases: [], ids, name: 'x', status: '' });
  ed.transpose(2);
  assert.match(ed.getState().status, /Transposed 2 chords .*1 chord was not changed .*“\?”.*Check the chords/);
});

test('pasted Ultimate Guitar text puts each chord where it was played', () => {
  const pasted = 'Amazing Grace Chords by John Newton\n[Verse 1]\nG          C       G\nAmazing grace how sweet the sound\n\n\n\n[Chorus]\nC   D/F#   Em7\n\ne|---3---|\nB|---0---|\n';
  assert.equal(pastedSongText(pasted), 'Amazing Grace Chords by John Newton\n[Verse 1]\n[G]Amazing gra[C]ce how s[G]weet the sound\n\n[Chorus]\n[C] [D/F#] [Em7]\n\n{start_of_tab}\ne|---3---|\nB|---0---|\n{end_of_tab}\n');
  // Text that already has [chords] in it is left as it is.
  assert.equal(pastedSongText('[G]Amazing [C]grace\n'), '[G]Amazing [C]grace\n');
});

test('chords changed one by one in Check the chords change on the page and are saved', async () => {
  const ids = { piece: 1, group: 1, page: 1 };
  const piece = (t, x) => ({ id: ids.piece++, kind: 'clip', x, y: 40, w: 10, h: 9, atlas: 0, sx: 0, sy: 0, sw: 1, sh: 1, word: ids.group, line: 1, block: 1, t, tok: ids.group++, chord: t });
  const ed = createEditor();
  ed.setDoc({ pages: [{ id: 1, w: 612, h: 792, pieces: [piece('G', 40), piece('C', 100), piece('D', 160)], sections: [] }], atlases: [], ids, name: 'x', status: '' });
  const [g, c] = ed.chordList();
  ed.changeChords(new Map([[g.key, 'A'], [c.key, 'D']]));
  const page = ed.getState().pages[0];
  assert.deepEqual(ed.chordList().map((e) => e.text), ['A', 'D', 'D']);
  assert.equal(page.pieces.filter((p) => p.kind === 'text' && p.chord).length, 2, 'the two changed chords are re-typed on the page');
  assert.ok(ed.getState().dirty);
  // A correction of the reading, by contrast, leaves the page's picture alone.
  ed.reviewChords(new Map([[ed.chordList()[2].key, 'Dsus4']]));
  assert.ok(ed.getState().pages[0].pieces.some((p) => p.kind === 'clip' && p.chord === 'Dsus4'));
});

test('typed songs: chords changed one by one go into the words', () => {
  const ed = createEditor();
  ed.startWriting(newWrite({}, 'Verse 1\n[G]Amazing [C]grace how [G]sweet\n'), { name: 'x' });
  const list = ed.chordList();
  ed.changeChords(new Map([[list[1].key, 'Cmaj7']]));
  assert.equal(ed.getState().write.text, 'Verse 1\n[G]Amazing [Cmaj7]grace how [G]sweet\n');
});

test('all the chords can be selected and made bold, also chords from a scan', () => {
  const ids = { piece: 1, group: 1, page: 1 };
  const piece = (t, x, chord) => ({ id: ids.piece++, kind: 'clip', x, y: 40, w: 10, h: 9, atlas: 0, sx: 0, sy: 0, sw: 1, sh: 1, word: ids.group, line: 1, block: 1, t, tok: ids.group++, ...(chord ? { chord: t } : {}) });
  const ed = createEditor();
  ed.setDoc({ pages: [{ id: 1, w: 612, h: 792, pieces: [piece('G', 40, true), piece('Amazing', 100), piece('C', 200, true)], sections: [] }], atlases: [], ids, name: 'x', status: '' });
  ed.selectChords();
  assert.equal(ed.getState().selection.size, 2);
  ed.setTextStyle({ bold: true, size: 14 });
  const chords = ed.getState().pages[0].pieces.filter((p) => p.chord);
  assert.ok(chords.every((p) => p.kind === 'text' && p.bold && p.size === 14), JSON.stringify(chords));
  assert.equal(ed.getState().pages[0].pieces.find((p) => p.t === 'Amazing').kind, 'clip', 'the words are untouched');
  assert.equal(ed.getState().textStyle.size, 12, 'new text boxes keep the plain style');
  ed.undo();
  assert.equal(ed.getState().pages[0].pieces.filter((p) => p.kind === 'clip' && p.chord).length, 2);
});

test('typed songs keep their chord style through a new layout', () => {
  const ed = createEditor();
  ed.startWriting(newWrite({}, 'Verse 1\n[G]Amazing [C]grace\n'), { name: 'x' });
  ed.selectChords();
  ed.setTextStyle({ bold: false, color: '#aa0000' });
  ed.transpose(2);
  const chords = ed.getState().pages[0].pieces.filter((p) => p.chord);
  assert.deepEqual(chords.map((p) => [p.text, p.bold, p.color]), [['A', false, '#aa0000'], ['D', false, '#aa0000']]);
  assert.deepEqual(ed.getState().write.chordStyle, { bold: false, color: '#aa0000' });
});

test('typing is one undo step per pause, and transposing is its own step', () => {
  const ed = createEditor();
  ed.startWriting(newWrite({}, '[G]Amazing\n'), { name: 'x' });
  ed.setWrite({ text: '[G]Amazing g\n' });
  ed.setWrite({ text: '[G]Amazing gr\n' });
  ed.transpose(2);
  ed.undo();
  assert.equal(ed.getState().write.text, '[G]Amazing gr\n');
  ed.undo();
  assert.equal(ed.getState().write.text, '[G]Amazing\n', 'the quick typing undoes in one step');
  ed.undo();
  assert.match(ed.getState().status, /^Nothing to undo/);
});

test('a typed song keeps its chord style when saved and opened again', async () => {
  const { validateSong } = await import('../src/lib/songSchema.js');
  const song = (chordStyle) => ({ format: 'chartshift-song', version: 1, atlasCount: 0, ids: {}, pages: [{ id: 1, w: 612, h: 792, pieces: [], sections: [] }], write: { meta: {}, text: '[G]x', chordStyle } });
  assert.deepEqual(validateSong(song({ bold: false, size: 14, color: '#aa0000', italic: true })).write.chordStyle, { bold: false, italic: true, size: 14, color: '#aa0000' });
  assert.equal(validateSong(song({ size: 'huge', color: 'red', evil: 1 })).write.chordStyle, undefined, 'nothing unknown survives');
});
