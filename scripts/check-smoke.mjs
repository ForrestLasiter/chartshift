// Runs the app's built-in smoke test in Electron and checks its report.
// Usage: node scripts/check-smoke.mjs [path-to-ChartShift.exe]
// Without a path it runs the source tree through the dev Electron binary.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const packaged = process.argv[2];
const electron = packaged || createRequire(import.meta.url)('electron');
const result = spawnSync(electron, packaged ? [] : ['.'], {
  cwd: root,
  encoding: 'utf8',
  timeout: 240000,
  env: { ...process.env, CHARTSHIFT_SMOKE: join(root, 'smoke.png'), CHARTSHIFT_SMOKE_OCR: '1', CHARTSHIFT_SHEET: join(root, 'test', 'fixtures', 'old-hundredth.png') },
});
const line = (result.stdout || '').split('\n').find((l) => l.startsWith('SMOKE REPORT:'));
if (!line) {
  console.error(result.stdout, result.stderr);
  const why = result.error?.code === 'ETIMEDOUT' ? 'It was stopped after 4 minutes.' : `It ended with ${result.signal || `code ${result.status}`}.`;
  throw new Error(`The smoke test did not produce a report. ${why}`);
}
const report = JSON.parse(line.slice('SMOKE REPORT:'.length));
console.log(JSON.stringify(report, null, 2));

const checks = {
  'sample opens': () => assert.match(report.status, /Opened Sample chart\.pdf: 2 pages/),
  'library read/write round-trips': () => assert.deepEqual(report.library, { readBack: 4, sameVersion: true }),
  'stale save is detected, not written': () => { assert.equal(report.conflict.detected, 'changed'); assert.equal(report.conflict.untouched, true); },
  'replace keeps the other version as a conflict copy': () => { assert.match(report.conflict.keptName, /^Shared \(conflict copy /); assert.equal(report.conflict.keptIsTheirs, true); },
  'save-as-copy leaves the original alone': () => { assert.match(report.conflict.copyName, /^Shared \(my copy /); assert.equal(report.conflict.copyLeftOriginal, true); },
  'reusing an existing name is detected': () => assert.equal(report.conflict.sameNameDetected, 'exists'),
  'copies made in the same second get distinct names and contents': () => assert.equal(report.conflict.copiesDistinct, true),
  'every control has an accessible name': () => assert.deepEqual([report.a11y.unnamedButtons, report.a11y.unlabelledFields, report.a11y.dialogUnnamed], [0, 0, 0]),
  'one page heading': () => assert.equal(report.a11y.headings, 1),
  'menu works from the keyboard': () => assert.deepEqual([report.a11y.menuFocusesFirstItem, report.a11y.menuArrowMoves, report.a11y.menuEscapeCloses], [true, true, true]),
  'inspector tabs work from the keyboard': () => assert.equal(report.a11y.tabsArrow, true),
  'dialogs are modal, labelled, and restore focus': () => assert.deepEqual([report.a11y.dialogModal, report.a11y.dialogClosesAndRestoresFocus], [true, true]),
  'sections are found from [bracketed] headings': () => assert.deepEqual(report.sections, [['Verse 1', 'Chorus', 'Verse 2'], ['Intro']]),
  'two pages fit side by side': () => assert.equal(report.sideBySide, true),
  'dragging onto another page moves the pieces there': () => {
    const { status, ...flags } = report.dragAcrossPages;
    assert.deepEqual(flags, { previewed: true, leftPageOne: true, arrivedOnPageTwo: true, underPointer: true });
    assert.match(status, /to page 2/);
    assert.equal(report.dragUndone, true);
  },
  'print preview shows every sheet, drawn and described': () => {
    const p = report.printPreview;
    assert.equal(p.title, 'Print preview');
    assert.deepEqual([p.sheets, p.drawn, p.unnamed, p.ownSizeChosen], [2, true, 0, true]);
    assert.match(p.captions[0], /^Sheet 1 of 2: page 1\. 8\.5 × 11 in portrait$/);
  },
  'print preview follows the paper choice': () => {
    const p = report.printPreview;
    assert.equal(p.mixedDefaultsToOnePaper, true);
    assert.deepEqual(p.fitted, ['portrait', 'portrait']);
    assert.match(p.fittedCaption, /turned sideways/);
    assert.deepEqual(p.ownSize, ['portrait', 'landscape']);
    assert.deepEqual([p.stillDrawn, p.closed], [true, true]);
  },
  'rescan finds the chords again and reports what changed': () => {
    const r = report.rescan;
    assert.equal(r.before, 0);
    assert.equal(r.after, 'G C G Em C D C G D Em C G D G G C G Em C D');
    assert.match(r.status, /^Found 20 chords\./);
    assert.equal(r.review, 'Check the chords');
    assert.match(r.again, /^Found 20 chords\. Nothing new was found\./);
  },
  'two columns fit a long song on fewer pages, inside the page, with long lines wrapped': () => {
    const c = report.columns;
    assert.ok(c.twoPages < c.onePages, `${c.twoPages} pages in two columns, ${c.onePages} in one`);
    assert.deepEqual([c.rightColumnUsed, c.insidePage, c.wrapped, c.saved], [true, true, true, 2]);
    assert.equal(c.allWordsKept, 16);
    assert.equal(c.chords, 64);
  },
  'a new song opens on the Write tab': () => {
    const w = report.writing;
    assert.deepEqual([w.dialog, w.tab, w.name], ['New song', 'Write', 'Morning Song']);
    assert.ok(w.blankPage.includes('Morning Song') && w.blankPage.includes('Verse 1') && w.blankPage.includes('Chorus'), String(w.blankPage));
  },
  'typed words and [chords] are laid out on the page': () => {
    const w = report.writing;
    for (const text of ['Morning light is on the hills', 'Every shadow fades', 'Lift it up, let it ring']) assert.ok(w.pageAfterTyping.includes(text), text);
    assert.deepEqual(w.chordPieces, ['G', 'C', 'Em', 'D', 'C', 'G']);
    assert.deepEqual(w.sectionsOnPage, ['Verse 1', 'Chorus']);
  },
  'syllable counts and the key\'s chords are shown': () => {
    const w = report.writing;
    assert.deepEqual(w.syllables, ['', '7', '5', '', '', '6']);
    assert.deepEqual(w.palette, ['G1', 'Am2m', 'Bm3m', 'C4', 'D5', 'Em6m', 'F#dim7°']);
    assert.equal(w.inserted, true);
  },
  'chord diagrams are added for the chords used': () => assert.deepEqual(report.writing.diagrams, ['G', 'C', 'Em', 'D']),
  'drafts are kept and restored; transposing rewrites the text': () => {
    const w = report.writing;
    assert.deepEqual(w.draftSaved, ['Draft 1']);
    assert.deepEqual(w.transposed, ['[A]Morning light is [D]on the hills', 'A']);
    assert.deepEqual(w.restored.slice(0, 2), ['[G]Morning light is [C]on the hills', 'G']);
    assert.deepEqual(w.restored[2], ['Before restoring', 'Draft 1']);
  },
  'the structure list reorders the song': () => {
    const w = report.writing;
    assert.deepEqual(w.structure, ['Verse 1', 'Chorus']);
    assert.equal(w.reordered, 'Chorus / Chorus,Verse 1');
  },
  'a written song survives saving and reopening': () => {
    const w = report.writing;
    assert.equal(w.savedAs, 'Morning Song');
    assert.deepEqual(w.reopened, { write: true, sameText: true, title: 'Morning Song', drafts: 2, diagrams: 'guitar', tab: 'Write', diagramPieces: 4 });
    assert.equal(w.unnamed, 0);
  },
  'a chart with no staffs has no sheet music to read': () => {
    assert.deepEqual(report.sheet.empty, { title: 'Read sheet music', text: 'No music was found. ChartShift looks for printed staffs (five lines) with notes on them.' });
  },
  'printed music is read: notes, key, chords bar by bar, and a tab preview': () => {
    const s = report.sheet;
    assert.equal(s.pages, 1);
    assert.equal(s.summary, '76 notes on 1 line of music. Key of G · 4/4');
    assert.equal(s.lines.length, 1);
    assert.match(s.lines[0], /^Line 1: \| G \| G \| G /);
    assert.match(s.preview, /^ +G +G /, 'chords above the tab, in line with it');
    const strings = s.preview.split('\n').filter((l) => /^[eBGDAE]\|/.test(l)).length;
    assert.ok(strings >= 6 && strings % 6 === 0, `${strings} string lines`);
    assert.deepEqual(s.boxes, [true, true], 'chords and note names, as the chart has no chords of its own');
    assert.equal(s.unnamed, 0);
  },
  'chords and note names go onto the page, and the chords transpose': () => {
    const s = report.sheet;
    assert.ok(s.chords.length >= 6 && s.chords[0] === 'G', s.chords.join(' '));
    assert.deepEqual(s.notes.slice(0, 4), ['G', 'G', 'F#', 'E'], 'the tune is the top part');
    assert.equal(s.notes.length, 19);
    assert.match(s.status, /^Added \d+ chords and 19 note names\./);
    assert.equal(s.transposed[0], 'A');
    assert.equal(s.transposed.length, s.chords.length);
  },
  'a chord and tab sheet is made as a new typed song': () => {
    const s = report.sheet;
    assert.deepEqual([s.written, s.name], [true, 'Old Hundredth (chords and tab)']);
    assert.ok(s.tabBlocks >= 1);
    assert.deepEqual(s.strings, ['e|', 'B|', 'G|', 'D|', 'A|', 'E|']);
    assert.equal(s.stringsLinedUp, true, 'six strings in a fixed-width font, one under another');
    assert.ok(s.sheetChords >= 6);
  },
  'a chord chart is made from the verse under the music': () => {
    const s = report.sheet;
    assert.equal(s.chartName, 'Old Hundredth (chord chart)', s.chartStatus);
    assert.match(s.chart, /^Verse 1\n\[G\]/, s.chart);
    assert.match(s.chart, /that on earth do dwell/);
    assert.match(s.chartStatus, /^Made a chord chart/);
  },
  'a hymn is found by title and opens as a chord chart': () => {
    const h = report.hymns;
    assert.match(h.count, /^\d{3} free songs/, h.count);
    assert.equal(h.focus, 'search', 'the search box has the focus');
    assert.equal(h.found[0], 'Amazing Grace', h.found.join(', '));
    assert.equal(h.unnamed, 0);
    assert.equal(h.name, 'Amazing Grace');
    assert.match(h.chart, /^Verse 1\n\[G\]Amazing grace/, h.chart);
    assert.match(h.chart, /Verse 2\n.*\[[A-G]/, 'later verses have chords');
  },
  'a hymnal is added from its index and songs are found by number': () => {
    const h = report.hymns;
    assert.match(h.read, /^1 of 2 songs found in the free library/, h.read);
    assert.equal(h.addUnnamed, 0);
    assert.match(h.byNumber[0], /^No\. 209\s*Amazing Grace/, h.byNumber.join(' | '));
    assert.equal(h.saved.current, 'Church Hymnal');
    assert.deepEqual(h.saved.books[0].entries.map((e) => [e.number, !!e.hymn]), [['209', true], ['46', false]]);
  },
  'a chord changed in Check the chords changes on the page and is still there after saving and reopening': () => {
    const c = report.church;
    assert.equal(c.firstWas, 'G');
    assert.equal(c.saveLabel, 'Save and change 1 chord on the page');
    assert.equal(c.changed, 'A');
    assert.equal(c.savedAs, 'Church check', 'Ctrl+S worked from inside a text field');
    assert.ok(c.reopenedBytes > 1000);
    assert.equal(c.afterReopen, 'A');
  },
  'all the chords can be selected and made bold at once': () => {
    const c = report.church;
    assert.ok(c.selected >= 20, `${c.selected} selected`);
    assert.ok(c.boldChords.length >= 20 && c.boldChords.every(Boolean), JSON.stringify(c.boldChords));
  },
  'text pasted from a website takes the page’s style, with its chords as chords': () => {
    const c = report.church;
    assert.deepEqual(c.pasted.map(([text, chord]) => [text, chord]), [['[Bridge]', false], ['C', true], ['G/B', true], ['Am7', true], ['Here I am to worship', false]]);
    const words = c.pasted.find(([text]) => text.startsWith('Here'));
    assert.equal(words[2], false, 'the words are not bold');
    assert.match(c.pasteStatus, /in the page's own style/);
    assert.equal(c.afterUndo, 0, 'Ctrl+Z takes the paste away');
    assert.match(c.undoStatus, /^Undone: Pasted/);
  },
  'the debug console opens and has a log': () => {
    assert.equal(report.church.debugTitle, 'Debug console');
    assert.ok(report.church.debugLines > 5, `${report.church.debugLines} lines`);
  },
  'a chord or a word is changed right on the page': () => {
    const n = report.newer;
    assert.equal(n.quickLabel, 'Change this chord');
    assert.equal(n.quickUnnamed, 0);
    assert.match(n.quickError, /not a chord name/);
    assert.equal(n.quickChord, 'G/B');
    assert.match(n.word.font, /Courier/);
    assert.equal(n.word.bold, false);
    assert.ok(n.word.pushed > 20, `the line moved along by ${n.word.pushed}`);
  },
  'the right-click menu, the highlighter and the key control work': () => {
    const n = report.newer;
    for (const item of ['Add a chord here…', 'Add a text box here', 'Copy', 'Paste', 'Delete']) assert.ok(n.menu.includes(item), item);
    assert.ok(n.menu[0].startsWith('Change chord'));
    assert.ok(n.menuFits && n.menuClosed);
    assert.deepEqual([n.ink, n.inkBar, n.toolAfterEscape], [1, true, 'select']);
    assert.deepEqual([n.keyWas, n.keyIs], ['Key of G', 'Key of Ab']);
    assert.ok(n.zoomed > 1.2 && n.zoomDrift < 1, `zoomed ${n.zoomed}, drifted ${n.zoomDrift}`);
  },
  'leaving a changed song asks first, and the start screen shows what was saved': () => {
    const n = report.newer;
    assert.match(n.ask, /^Save .Newer check. first/);
    assert.ok(n.stayed && n.home);
    assert.ok(n.thumbs >= 1);
    assert.deepEqual([n.homeUnnamed, n.homeH1], [0, 1]);
  },
  'the library knows keys and words, and setlists keep a key and a note': () => {
    const n = report.newer;
    assert.equal(n.songKey, 'Ab');
    assert.ok(n.foundByWords.includes('Newer check') && n.foundByWords.length < 3, n.foundByWords.join());
    assert.deepEqual(n.setlist.extras, [{ shift: 2, note: 'Softly' }, { shift: 0, note: '' }]);
    assert.equal(n.setlistUnnamed, 0);
    assert.equal(n.shiftShown, 'Bb (+2)');
  },
  'Perform mode opens a setlist in its keys, turns pages and closes': () => {
    const p = report.newer.perform;
    assert.match(p.key, /^Bb/);
    assert.equal(p.note, 'Softly');
    assert.match(p.status, /Left out 1 song no longer in the library/);
    assert.ok(p.drawn >= 1 && p.turned && p.night && !p.unnamed, JSON.stringify(p));
    assert.ok(report.newer.performClosed);
  },
  'Perform mode jumps to a part of the song and points it out': () => {
    const { parts, partsUnnamed, jumped } = report.newer;
    assert.ok(parts.length > 1 && parts.some((p) => /verse|chorus/i.test(p)), parts.join());
    assert.equal(partsUnnamed, 0);
    assert.deepEqual(jumped, { moved: true, onSheet: true, listClosed: true, marked: true });
  },
  'songs are tagged and filtered by tag': () => {
    const { tags } = report.newer;
    assert.deepEqual(tags.shown, ['Christmas', 'slow']);
    assert.ok(tags.before > 1);
    assert.deepEqual(tags.filtered, ['Newer check']);
    assert.equal(tags.unnamed, 0);
  },
  'a setlist is copied and renamed, and a new one never replaces another': () => {
    const { copied } = report.newer;
    assert.equal(copied.now, 'Week after');
    assert.deepEqual(copied.sets, [['Newer set', 2, 2], ['Week after', 2, 2]]);
    assert.match(copied.refused, /already exists/);
    assert.equal(copied.kept, 2);
    assert.deepEqual(copied.offered, ['Newer check']);
    assert.deepEqual(copied.added, [['Newer check', 'Not there', 'Newer check'], 2]);
  },
  'a capo in Perform mode changes the shapes and not the key': () => {
    const { capo } = report.newer;
    assert.match(capo.key, /^Bb/);
    assert.deepEqual({ ...capo, key: '' }, { key: '', says: 'Capo 3: G shapes', changed: true, stays: '3', back: true });
  },
  'a setlist holds the rest of the service, its length, and copies as text': () => {
    const { service } = report.newer;
    assert.deepEqual(service.item, ['Newer check', { shift: 0, note: '', item: true }]);
    assert.equal(service.minutes, 5);
    assert.equal(service.length, '3 songs · about 5 minutes, with 3 not timed');
    assert.equal(service.unnamed, 0);
    assert.match(service.text, /^Week after\n\n1\. Newer check \(Bb\), 5 min - Softly\n2\. Not there\n3\. Newer check \(Ab\)\n4\. Newer check$/);
    assert.deepEqual(service.card, ['Newer check', 1, '–']);
    assert.deepEqual(service.order, ['Print preview', 1]);
  },
  'Perform mode remembers the capo and tempo, each key having its own capo': () => {
    assert.deepEqual(report.newer.kept, { capo: '1', tempo: '72', key: 'Bb', otherKey: ['Ab', '0'] });
  },
  'finger shapes are drawn, and chords are made plain and brought back': () => {
    const { shapes, simple } = report.newer;
    assert.ok(shapes.drawn >= 3);
    assert.match(shapes.first, /frets from the lowest string/);
    assert.equal(shapes.unnamed, 0);
    assert.equal(simple.typed, '[C]Hello [Am]there [G]my [Bdim]friend');
    assert.equal(simple.undone, '[Cmaj7]Hello [Am7]there [G/B]my [Bdim]friend');
    assert.match(simple.words, /Hello there my friend/);
    assert.equal(simple.chart, true);
    assert.equal(simple.dialog[0], simple.dialog[1]);
    assert.equal(simple.dialog[2], 0);
  },
  'tags and running orders survive a zip and a move to another folder': () => {
    const { before, imported, folder } = report.moved;
    assert.deepEqual(before.tags, ['Christmas', 'slow']);
    assert.equal(before.item.item, true);
    assert.deepEqual(imported, before);
    assert.deepEqual(folder, before);
  },
  'the words can be printed without the chords': () => {
    assert.equal(report.newer.wordsSheet[0], 'Print preview');
    assert.ok(report.newer.wordsSheet[1] >= 1);
  },
  'the shortcuts sheet opens, and a dropped text file becomes a song': () => {
    assert.equal(report.newer.shortcuts, 'Keyboard and mouse');
    assert.deepEqual(report.newer.dropped, { name: 'Dropped', text: 'Verse 1\n[G]Hello th[C]ere world\n' });
  },
  'words are found and replaced, and it can be undone': () => {
    const n = report.newer;
    assert.equal(n.phrase, '1 of 2');
    assert.ok(n.phraseSelected >= 8);
    assert.equal(n.findUnnamed, 0);
    assert.match(n.replaced[0], /^Replaced \d/);
    assert.ok(n.replaced[1] >= 1);
    assert.equal(n.replaceUndone, 0);
  },
  'a saved PDF keeps its words: opened again, every chord is known without OCR': () => {
    const [before, after] = report.newer.pdfChords;
    assert.equal(after, before);
    assert.ok(report.newer.pdfWords.includes('Morning'), report.newer.pdfWords.join());
  },
  'songs opened from Explorer open here, and library songs save back to the library': () => {
    assert.deepEqual(report.explorer, [['From Explorer', null], ['Newer check', 'Newer check']]);
  },
  'many files are added to the library at once, with a report': () => {
    const n = report.newer;
    assert.match(n.many, /^Added 2 songs to the library\. “Newer check” was already there/);
    assert.match(n.many, /Could not add: Bad\.pdf/);
    assert.deepEqual(n.manyThere, [true, true]);
  },
  'the camera and the microphone are refused': () => {
    // Refused by the app, or (on a PC without one) not there at all; never granted.
    for (const device of ['camera', 'microphone']) assert.ok(['NotAllowedError', 'NotFoundError', 'NotReadableError'].includes(report.devices[device]), `${device}: ${report.devices[device]}`);
  },
  'checking for updates asks GitHub and reports the result': () => {
    const u = report.updates;
    assert.equal(u.title, 'Check for updates');
    assert.equal(u.unnamed, 0);
    if (u.check.offline) { console.log('       (no internet: update check answered "' + u.check.offline + '")'); assert.match(u.shown, /GitHub|internet/); return; }
    assert.match(u.check.latest, /^\d+\.\d+\.\d+$/);
    assert.match(u.check.name, /^ChartShift-Setup-\d+\.\d+\.\d+\.exe$/);
    assert.equal(typeof u.check.available, 'boolean');
    assert.equal(u.check.hidesUrl, true);
    assert.match(u.shown, u.check.available ? /is available/ : /up to date/);
  },
  'nothing is downloaded or run without an update to install': () => {
    const u = report.updates;
    if (!u.check.offline && u.check.available === false) assert.match(u.downloadRefusedWhenCurrent, /no update to download/);
    assert.match(u.installRefusedWithoutDownload, /not been downloaded/);
  },
  'the start-up check is off by default and the setting is remembered': () => {
    const u = report.updates;
    assert.deepEqual([u.settingDefault, u.settingOn, u.settingOff, u.noteWhenOff], [false, true, false, false]);
    assert.equal(u.settingIgnoresJunk, '{"checkUpdatesAtStartup":true}', 'only the known setting is accepted, and only as true or false');
  },
  'with the setting on, a newer version is announced at start-up': () => {
    const st = report.startup;
    assert.equal(st.quietWhenOff, true, 'nothing is checked or shown while the setting is off');
    if (report.updates.check.offline) { console.log('       (no internet: start-up check not exercised)'); return; }
    assert.equal(st.note, 'Update available');
    assert.match(st.status, /^ChartShift \d+\.\d+\.\d+ is available/);
    assert.match(st.dialog, /is available\. You have 0\.0\.1/);
    assert.deepEqual([st.checkbox, st.offersDownload], [true, true]);
  },
  'recovery saves, loads and clears': () => assert.deepEqual(report.recovery, { name: 'x', baseVersion: 'abc', cleared: true }),
  'CSP header is served': () => assert.match(report.csp || '', /default-src 'none'/),
  'eval is blocked': () => assert.equal(report.evalBlocked, true),
  'inline script is blocked': () => assert.equal(report.inlineScriptBlocked, true),
  'path traversal is refused': () => assert.ok(report.traversal.every((s) => s === 403 || s === 404 || s === 'blocked'), String(report.traversal)),
  'remote fetch is blocked': () => assert.equal(report.remoteFetch, 'blocked'),
  'pop-ups are denied': () => assert.equal(report.popup, true),
  'navigation away is blocked': () => assert.match(report.urlAfterNavigation, /^app:\/\/chartshift\//),
  'a second window gets no IPC access': () => assert.equal(report.otherWindow, 'refused'),
  'mixed page sizes print as separate sheet sizes': () => assert.deepEqual(report.mixedPrint, ['612x792', '792x612', '420x595', '612x792']),
  'OCR works under the CSP and finds every chord on the sample': () => assert.match(report.ocr || '', /^Found 20 chords\. Check them/),
};
let failed = 0;
for (const [name, check] of Object.entries(checks)) {
  try { check(); console.log('ok   -', name); } catch (error) { failed++; console.log('FAIL -', name, '\n      ', error.message.split('\n').slice(0, 14).join('\n       ')); }
}
if (failed) { console.error(`${failed} smoke check(s) failed.`); process.exit(1); }
console.log('All smoke checks passed.');
