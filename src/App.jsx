import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createEditor, useEditorState, LEVELS } from './editor/store.js';
import { PageView } from './PageView.jsx';
import { Inspector } from './Inspector.jsx';
import { SheetMusicDialog } from './SheetMusicDialog.jsx';
import { UpdateDialog } from './UpdateDialog.jsx';
import { Icon, Logo } from './icons.jsx';
import { ContextMenu, IconButton, Menu, Segmented, useMedia } from './ui.jsx';
import { ChordReviewDialog, ConflictDialog, LibraryDialog, NameDialog, NewSongDialog, PrintPreviewDialog, RecoverDialog, UnsavedDialog } from './dialogs.jsx';
import { HomeView } from './HomeView.jsx';
import { PerformView } from './PerformView.jsx';
import { ChordShapesDialog } from './ChordShapes.jsx';
import { ShortcutsDialog } from './ShortcutsDialog.jsx';
import { pageMenuItems } from './pageMenu.js';
import { useCanvasMoves } from './canvasMoves.js';
import { INK_COLORS, INK_WIDTHS } from './lib/ink.js';
import { applyTheme, getPref, setPref } from './lib/prefs.js';
import { HymnDialog } from './HymnDialog.jsx';
import { DebugDialog } from './DebugDialog.jsx';
import { log } from './lib/debugLog.js';
import { OPENABLE, baseName, readFile } from './lib/openFile.js';
import { FindBar } from './FindBar.jsx';
import { loadProject, saveProject } from './lib/project.js';
import { exportPdf, exportSetlistPdf, printImages } from './lib/exporter.js';
import { exportChordPro, headingOf } from './lib/chordpro.js';
import { pastedSongText } from './lib/pasteText.js';
import { joinChordPro, splitChordPro, wordsOnly } from './lib/songtext.js';
import { layoutWritten, newWrite } from './editor/writing.js';
import { renderPageCanvas } from './lib/render.js';
import { FONTS, measureText } from './lib/text.js';
import { enlarge } from './lib/layout.js';
import { KEY_CHOICES, keyName } from './lib/chords.js';
import { createRecoveryQueue } from './lib/recoveryQueue.js';
import { needsReading } from './lib/textlayer.js';
import { planPrint } from './lib/printPlan.js';
import { LIMITS } from './lib/songSchema.js';
import * as platform from './lib/platform.js';
import { setlistLength } from './lib/songInfo.js';

const ZOOM_STEPS = [0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 3];
const AUTOSAVE_MS = 15000;
const OCR_DPI = 300;
// Sheet music is read from a 300 dpi picture of the page, like printed text.
const SHEET_DPI = 300;
const LEVEL_HELP = {
  section: 'Whole sections (Verse, Chorus…)',
  block: 'A chord line with its lyric line, a staff, a tab system',
  line: 'One line at a time',
  word: 'One word or chord at a time',
  letter: 'Single letters and marks',
};
const TOOLS = [
  { id: 'select', label: 'Move', icon: 'move', help: 'Move: click or drag a box to select, then drag to move (V)' },
  { id: 'text', label: 'Text box', icon: 'text', help: 'Text box: click the page to type new text (T)' },
  { id: 'highlight', label: 'Highlighter', icon: 'highlighter', help: 'Highlighter: draw over the page; hold Shift for a straight line (H)' },
  { id: 'pen', label: 'Pen', icon: 'pen', help: 'Pen: draw on the page; hold Shift for a straight line (P)' },
  { id: 'erase', label: 'Eraser', icon: 'eraser', help: 'Eraser: click or drag across letters to remove them (E)' },
];

const TOOL_KEYS = { v: 'select', t: 'text', h: 'highlight', p: 'pen', e: 'erase' };
// A loaded song moved by some half steps (a setlist can ask for another key).
function inKey(song, shift) {
  if (!shift) return song;
  const ed = createEditor();
  ed.setDoc({ ...song, name: '', status: '' });
  ed.transpose(shift);
  const { pages, write } = ed.getState();
  return { ...song, pages, write, ids: ed.ids };
}
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// The song's key, always in reach: a half step down or up, or straight to a key.
function KeyControl({ editor, pages, write }) {
  const key = useMemo(() => editor.songKey(), [editor, pages, write]);
  const go = (index) => {
    let steps = (index - key.index + 12) % 12;
    if (steps > 6) steps -= 12;
    if (steps) editor.transpose(steps);
  };
  return (
    <div className="key-control" role="group" aria-label="Key of the song">
      <IconButton icon="minus" label="Down a half step" hint="Transpose down a half step ([)" disabled={!key} onClick={() => editor.transpose(-1)} />
      <select value={key ? key.index : ''} disabled={!key} aria-label="Key" title={key ? 'The key of the song: choose another to transpose it' : 'No chords found yet'} onChange={(e) => go(Number(e.target.value))}>
        {!key && <option value="">No key</option>}
        {key && KEY_CHOICES.map((k) => <option key={k.index} value={k.index}>Key of {keyName({ index: k.index, minor: key.minor })}</option>)}
      </select>
      <IconButton icon="plus" label="Up a half step" hint="Transpose up a half step (])" disabled={!key} onClick={() => editor.transpose(1)} />
    </div>
  );
}

export function App() {
  const editor = useMemo(createEditor, []);
  // Exposed for development and for the test harness (/?debug).
  if (import.meta.env.DEV || new URLSearchParams(location.search).has('debug')) window.__editor = editor;
  const state = useEditorState(editor);
  // Every status message goes into the debug console's log.
  useEffect(() => { if (state.status) log('status', state.status); }, [state.status]);
  const workspace = useRef(null);
  // 'library' | 'review' | 'saveName', or { type: 'conflict' | 'print', ... }
  const [dialog, setDialog] = useState(null);
  const dialogType = typeof dialog === 'string' ? dialog : dialog?.type;
  // Autosaves and clears go through one queue so a slow autosave can never
  // bring back a recovery copy that a save has just cleared.
  const recovery = useMemo(() => createRecoveryQueue(platform.recovery), []);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [inspectorTab, setInspectorTab] = useState('sections');
  const [menu, setMenu] = useState(null); // the right-click menu: { at, items }
  const [perform, setPerform] = useState(null); // { title, songs } while playing
  const [recovering, setRecovering] = useState(null); // { name, answer } while offering unsaved work back
  // Settled once the start-up work (the sample, unsaved work) is over.
  const started = useRef(null);
  if (!started.current) { let done; const ready = new Promise((resolve) => { done = resolve; }); started.current = { ready, done }; }
  const [asking, setAsking] = useState(null); // { name, answer } while asking about unsaved changes
  const afterSave = useRef(null); // told true once the song is saved, false if saving is given up
  const [dropping, setDropping] = useState(false);
  const [finding, setFinding] = useState(false); // the find bar is open
  const [theme, setTheme] = useState(() => getPref('theme', 'system'));
  const [newVersion, setNewVersion] = useState(null); // a newer release found by the start-up check
  const narrow = useMedia('(max-width: 1180px)');
  const closeMenu = useCallback(() => setMenu(null), []);
  const { pages, selection, zoom, busy } = state;
  const hasDoc = !!pages;

  const fitZoom = useCallback((page) => {
    const width = (workspace.current?.clientWidth || 1000) - 84;
    return Math.max(0.5, Math.min(2, Math.round((width / page.w) * 100) / 100));
  }, []);

  // Zoom at which two pages fit next to each other.
  const fitTwoZoom = useCallback((pageList) => {
    const width = (workspace.current?.clientWidth || 1000) - 84 - 24;
    const widest = Math.max(...pageList.map((p) => p.w));
    return Math.max(0.3, Math.min(2, Math.floor((width / (2 * widest)) * 100) / 100));
  }, []);

  const run = useCallback(async (message, task) => {
    editor.set({ busy: message });
    try {
      await task((text) => editor.set({ busy: text }));
    } catch (error) {
      console.error(error);
      editor.set({ status: error.message || 'Something went wrong.' });
    } finally {
      editor.set({ busy: '' });
    }
  }, [editor]);

  const showDoc = useCallback((doc, { keepRecovery = false } = {}) => {
    editor.setDoc(doc);
    // Whatever was parked for the previous song no longer applies.
    if (!keepRecovery) recovery.clear().catch(() => {});
    // Measure after the sidebar has appeared, so the page fits the space that is left.
    setTimeout(() => editor.set({ zoom: fitZoom(doc.pages[0]) }), 0);
  }, [editor, fitZoom, recovery]);

  // Opens a song that is written as text, on the Write tab.
  const startWritten = useCallback((write, name, status) => {
    editor.startWriting(write, { name, status });
    recovery.clear().catch(() => {});
    setInspectorOpen(true);
    setInspectorTab('write');
    setTimeout(() => editor.set({ zoom: fitZoom(editor.getState().pages[0]) }), 0);
  }, [editor, recovery, fitZoom]);

  // `saved` = { name, version } when the file came from the library.
  const openInto = useCallback(async (file, saved, progress) => {
    const read = await readFile(file, progress);
    const { name } = read;
    if (read.kind === 'song') {
      const { doc } = read;
      showDoc({ ...doc, name, savedAs: saved?.name ?? null, baseVersion: saved?.version ?? null, status: `Opened ${name}: ${plural(doc.pages.length, 'page')}.` });
      if (doc.write) setInspectorTab('write');
      return;
    }
    if (read.kind === 'written') {
      startWritten(read.write, name, read.how === 'text' ? `Opened ${file.name}, with the chords put into the words. Check where they landed.`
        : `Opened ChordPro song ${name}. Edit its words and chords on the Write tab.`);
      return;
    }
    const { pages: imported, atlases, ids, notes } = read;
    const count = imported.reduce((n, p) => n + p.pieces.length, 0);
    const extras = [
      notes.straightened && `straightened ${plural(notes.straightened, 'page')}`,
      notes.whitened && `whitened the paper on ${plural(notes.whitened, 'page')}`,
      notes.chords && `found ${plural(notes.chords, 'chord')}`,
    ].filter(Boolean);
    const hint = notes.scans ? ' This is a scan: use “Read text from scan” before transposing.'
      : notes.missed ? ` ${notes.missed} words have no text in this PDF, so chords among them were not found: use “Read the missed text” on the Chords tab.` : '';
    if (notes.missed) setInspectorTab('chords');
    showDoc({
      pages: imported, atlases, ids, name,
      status: `Opened ${file.name}: ${plural(imported.length, 'page')}, ${count} movable pieces${extras.length ? `; ${extras.join(', ')}` : ''}.${hint}`,
    });
  }, [showDoc, startWritten]);

  // A file that cannot be opened leaves the current song untouched and says why.
  const loadFile = useCallback((file, saved = null) => run('Opening…', async (progress) => {
    try {
      await openInto(file, saved, progress);
    } catch (error) {
      console.error(error);
      throw new Error(`Could not open ${file.name}. ${error.message}`);
    }
  }), [run, openInto]);

  const settleSave = (saved) => { const tell = afterSave.current; afterSave.current = null; tell?.(saved); };

  // Before another song takes this one's place: save it, let it go, or stay.
  // Answers true when it is fine to carry on.
  const confirmDiscard = useCallback(async () => {
    const st = editor.getState();
    if (!st.dirty) return true;
    // Test runs answer for themselves, except when they are testing this.
    if (new URLSearchParams(location.search).has('debug') && !window.__askInApp) return window.confirm('Discard?');
    const answer = await new Promise((resolve) => setAsking({ name: st.name || 'Untitled song', answer: resolve }));
    setAsking(null);
    if (answer !== 'save') return answer === 'discard';
    return new Promise((resolve) => { afterSave.current = resolve; saveRef.current(false); });
  }, [editor]);
  const saveRef = useRef(null);
  const startNew = useCallback(async () => { if (await confirmDiscard()) setDialog('newSong'); }, [confirmDiscard]);
  const goHome = useCallback(async () => {
    if (editor.getState().editing) editor.endEdit();
    if (!(await confirmDiscard())) return;
    editor.closeDoc();
    recovery.clear().catch(() => {});
  }, [editor, confirmDiscard, recovery]);

  const open = useCallback(async () => {
    if (!(await confirmDiscard())) return;
    const file = await platform.openFile();
    if (file?.library) await openRef.current(file.library, true);
    else if (file) await loadFile(file);
  }, [loadFile, confirmDiscard]);
  const openRef = useRef(null);

  // Test runs (?debug) hand files in directly instead of through the file dialog.
  useEffect(() => {
    if (new URLSearchParams(location.search).has('debug')) {
      window.__openFile = (name, data) => loadFile({ name, data });
      window.__makePdf = () => exportPdf(editor.getState().pages, editor.atlases, null, 'Test');
      window.__addFiles = (files) => addRef.current(files);
    }
  }, [editor, loadFile]);
  const addRef = useRef(null);

  const openSample = useCallback(async () => {
    if (!(await confirmDiscard())) return;
    const response = await fetch('./sample.pdf');
    await loadFile({ name: 'Sample chart.pdf', data: new Uint8Array(await response.arrayBuffer()) });
  }, [loadFile, confirmDiscard]);

  const openFromLibrary = useCallback(async (name, asked = false) => {
    if (asked !== true && !(await confirmDiscard())) return;
    setDialog(null);
    let file;
    try {
      file = await platform.library.read(name);
    } catch (error) {
      return editor.set({ status: `Could not open “${name}”. ${error.message}` });
    }
    await loadFile({ name: `${name}.chartshift`, data: file.data }, { name, version: file.version });
  }, [editor, loadFile, confirmDiscard]);

  openRef.current = openFromLibrary;

  // A song double-clicked in Explorer.
  useEffect(() => platform.watchOpenedFiles(async (file) => {
    await started.current.ready;
    if (!(await confirmDiscard())) return;
    setDialog(null);
    setPerform(null);
    if (file.library) await openRef.current(file.library, true);
    else await loadFile(file);
  }), [loadFile, confirmDiscard]);

  // Many files into the library at once: files = [{ name, read }]. Names that
  // are already there are left alone. Returns what happened, in words.
  const addToLibrary = useCallback(async (files) => {
    let report = '';
    await run('Adding songs…', async (progress) => {
      const added = [], there = [], failed = [];
      for (const [i, file] of files.entries()) {
        progress(`Adding ${file.name} (${i + 1} of ${files.length})…`);
        try {
          if (!OPENABLE.test(file.name)) throw new Error('it is not a kind of file ChartShift can open');
          if (await platform.library.exists(baseName(file.name))) { there.push(baseName(file.name)); continue; }
          const read = await readFile({ name: file.name, data: await file.read() }, (text) => progress(`${file.name} (${i + 1} of ${files.length}): ${text}`));
          let doc = read.kind === 'song' ? read.doc : read;
          if (read.kind === 'written') {
            const ed = createEditor();
            ed.startWriting(read.write, { name: read.name });
            doc = { pages: ed.getState().pages, atlases: [], ids: ed.ids, write: ed.getState().write };
          }
          const data = await saveProject({ pages: doc.pages, atlases: doc.atlases, ids: doc.ids, write: doc.write || null });
          const result = await platform.library.write(baseName(file.name), data, { expect: null, onConflict: 'ask' });
          if (result.conflict) there.push(baseName(file.name)); else added.push(result.name);
        } catch (error) {
          console.error(error);
          failed.push(`${file.name} (${error.message.replace(/\.$/, '')})`);
        }
      }
      report = [`Added ${plural(added.length, 'song')} to the library.`,
        there.length && `${there.length === 1 ? `“${there[0]}” was` : `${there.length} were`} already there and left as ${there.length === 1 ? 'it was' : 'they were'}.`,
        failed.length && `Could not add: ${failed.join('; ')}.`].filter(Boolean).join(' ');
      editor.set({ status: report });
    });
    return report;
  }, [editor, run]);

  addRef.current = addToLibrary;

  // Saves to the library. `expect` is the version this editor last read or
  // wrote under that name; if the library's copy is now different (changed on
  // another PC, or a different song with the same name) nothing is written and
  // the user is asked what to do. See the README, "When two PCs change a song".
  const writeSong = useCallback((name, { expect = null, onConflict = 'ask' } = {}) => run('Saving song…', async () => {
    const st = editor.getState();
    const data = await saveProject({ pages: st.pages, atlases: editor.atlases, ids: editor.ids, write: st.write });
    const result = await platform.library.write(name, data, { expect, onConflict }).catch((error) => { settleSave(false); throw error; });
    if (result.conflict) return setDialog({ type: 'conflict', conflict: result.conflict, expect });
    recovery.clear().catch(() => {});
    const note = result.kept?.length
      ? ` ${result.kept.length === 1 ? 'The other version was' : `${result.kept.length} other versions were`} kept as ${result.kept.map((k) => `“${k}”`).join(', ')}.`
      : result.savedAsCopy ? ' The other version was left as it was.' : '';
    editor.set({ savedAs: result.name, name: result.name, baseVersion: result.version, dirty: false, status: `Saved “${result.name}” to the library.${note}` });
    settleSave(true);
  }), [editor, run, recovery]);

  const saveSong = useCallback((saveAs = false) => {
    // A text box still being typed in is part of what is saved.
    if (editor.getState().editing) editor.endEdit();
    const st = editor.getState();
    if (!st.pages) return;
    if (st.savedAs && !saveAs) writeSong(st.savedAs, { expect: st.baseVersion });
    else setDialog('saveName');
  }, [editor, writeSong]);

  saveRef.current = saveSong;

  const savePdf = useCallback(() => run('Making PDF…', async (progress) => {
    if (editor.getState().editing) editor.endEdit();
    const st = editor.getState();
    const data = await exportPdf(st.pages, editor.atlases, progress, st.name || 'Untitled');
    const saved = await platform.saveFile({ kind: 'pdf', suggestedName: `${st.name || 'Untitled'}.pdf`, data });
    if (saved) editor.set({ status: `Saved PDF ${saved.name}.` });
  }), [editor, run]);

  // docs = [{ pages, atlases }]. `choice` says which sheet each page goes on.
  const printDocs = useCallback((docs, choice, label) => run('Preparing to print…', async (progress) => {
    const plan = planPrint(docs.flatMap((d) => d.pages), choice);
    const images = [];
    let offset = 0;
    for (const doc of docs) {
      images.push(...(await printImages(doc.pages, doc.atlases, progress, plan.slice(offset, offset + doc.pages.length))));
      offset += doc.pages.length;
    }
    editor.set({ busy: 'Waiting for the print dialog…' });
    const outcome = await platform.printPages(images);
    editor.set({ status: outcome?.success ? `${label} sent to printer.` : 'Printing was cancelled.' });
  }), [editor, run]);

  // Printing starts with a preview, where the paper can be chosen.
  const requestPrint = useCallback((docs, label) => setDialog({ type: 'print', docs, label }), []);

  // Playing from the screen: this song, or a setlist.
  const performSong = useCallback(() => {
    if (editor.getState().editing) editor.endEdit();
    const st = editor.getState();
    if (st.pages) setPerform({ title: '', songs: [{ name: st.name, saved: st.savedAs, pages: st.pages, atlases: editor.atlases, ids: editor.ids, write: st.write }] });
  }, [editor]);

  const print = useCallback(() => {
    if (editor.getState().editing) editor.endEdit();
    const st = editor.getState();
    if (st.pages) requestPrint([{ pages: st.pages, atlases: editor.atlases }], 'Song');
  }, [editor, requestPrint]);

  // The song as text without its chords: { meta, text }, or null (and a word about why).
  const justWords = useCallback(() => {
    if (editor.getState().editing) editor.endEdit();
    const st = editor.getState();
    const source = st.write ? st.write : splitChordPro(exportChordPro(st.pages, st.name || 'Untitled') || '');
    const text = wordsOnly(source.text);
    if (!text) { editor.set({ status: st.write ? 'There are no words in this song yet.' : 'No words are known in this chart. For a scan, use “Read text from scan” on the Chords tab first.' }); return null; }
    return { title: source.meta.title || st.name || 'Untitled', artist: source.meta.artist, text, columns: st.write?.columns };
  }, [editor]);

  const printWords = useCallback(() => {
    const words = justWords();
    if (!words) return;
    const pages = layoutWritten({ ...newWrite({ title: words.title, artist: words.artist }, words.text), columns: words.columns }, { piece: 1, group: 1, page: 1 });
    requestPrint([{ pages, atlases: [] }], 'Words only');
  }, [justWords, requestPrint]);

  const copyWords = useCallback(async () => {
    const words = justWords();
    if (!words) return;
    await platform.writeClipboardText(`${words.title}\n\n${words.text}\n`);
    editor.set({ status: 'Copied the words, without the chords. Paste them wherever you like.' });
  }, [editor, justWords]);

  const saveChordPro = useCallback(async () => {
    const st = editor.getState();
    const text = st.write ? joinChordPro({ ...st.write.meta, title: st.write.meta.title || st.name }, st.write.text) : exportChordPro(st.pages, st.name || 'Untitled');
    if (!text) return editor.set({ status: 'There is no readable text to export yet. For a scan, use “Read text from scan” first.' });
    const saved = await platform.saveFile({ kind: 'cho', suggestedName: `${st.name || 'Untitled'}.cho`, data: new TextEncoder().encode(text) });
    if (saved) editor.set({ status: `Exported ChordPro file ${saved.name}.` });
  }, [editor]);

  // A song from the free hymn library, opened as a written song (so it can
  // be put in another key, given a capo, and so on).
  const openHymn = useCallback(async ({ hymn, number, book }) => {
    if (!(await confirmDiscard())) return;
    setDialog(null);
    const { meta, text } = splitChordPro(hymn.chart);
    const credit = [hymn.writer, hymn.credit].filter(Boolean).join(' · ');
    startWritten(newWrite({ ...meta, artist: meta.artist || credit }, text), hymn.title,
      `Opened “${hymn.title}”${number ? ` (No. ${number} in ${book})` : ''} from the free hymn library (${hymn.source}, ${hymn.credit.toLowerCase() === 'public domain' ? 'public domain' : hymn.credit}). Change its key on the Write tab.`);
  }, [startWritten, confirmDiscard]);

  // The toolbar's and the menu's Copy.
  const copySelection = useCallback(() => {
    editor.copy();
    // Its words go to the clipboard too, for other programs (and so Paste knows what was copied last).
    editor.clipboardText = editor.selectedText();
    platform.writeClipboardText(editor.clipboardText);
  }, [editor]);

  // Song text pasted from another program (see the paste handler below).
  const pasteSongText = useCallback((text) => {
    const st = editor.getState();
    if (st.write) {
      const added = pastedSongText(text);
      editor.setWrite({ text: `${st.write.text.replace(/\s+$/, '')}${st.write.text.trim() ? '\n\n' : ''}${added}` }, 'Pasted at the end of the song, with the chords put into the words. Check where they landed.');
      return;
    }
    if (st.pages) { editor.pasteTextOnPage(text); return; }
    // Nothing open: the pasted song becomes a new typed song. Ultimate Guitar's
    // first line is often "Title Chords by Artist".
    const body = pastedSongText(text).split('\n');
    const first = body[0]?.trim() || '';
    const titled = first && !headingOf(first) && !/\[/.test(first) && first.length <= 80;
    const credit = titled ? first.match(/^(.*?)\s+(?:chords|tabs?|ukulele chords)?\s*by\s+(.+)$/i) : null;
    const meta = titled ? { title: credit ? credit[1] : first, artist: credit ? credit[2] : '' } : {};
    if (titled) body.shift();
    startWritten(newWrite(meta, body.join('\n').replace(/^\n+/, '')), meta.title || 'Pasted song',
      'Made a song from the pasted text, with the chords put into the words. Check where they landed.');
  }, [editor, startWritten]);

  // The toolbar's Paste: whatever was copied last, here or in another program.
  const pasteButton = useCallback(async () => {
    const text = await platform.readClipboardText();
    const ours = editor.clipboard?.length && (!text || text === editor.clipboardText);
    if (ours) return editor.paste();
    if (text && text.trim()) return pasteSongText(text);
    editor.set({ status: 'There is nothing to paste. Copy something first.' });
  }, [editor, pasteSongText]);

  const newSong = useCallback((meta) => {
    setDialog(null);
    startWritten(newWrite(meta, 'Verse 1\n\n\nChorus\n'), meta.title || 'Untitled song');
  }, [startWritten]);

  // Makes a typed song out of a chart's recognised text. The chart itself is left as it is.
  const convertToText = useCallback(async () => {
    const st = editor.getState();
    const source = exportChordPro(st.pages, st.name || 'Untitled');
    if (!source) return editor.set({ status: 'This chart has no readable text yet. On the Chords tab, use “Read text from scan” first.' });
    if (!(await confirmDiscard())) return;
    const { meta, text } = splitChordPro(source);
    const key = editor.songKey();
    // A long song is set in two columns, as charts usually are, to keep it to a few pages.
    const typed = { ...newWrite({ ...meta, key: key ? keyName(key) : '' }, text), columns: text.split('\n').length > 40 ? 2 : 1 };
    startWritten(typed, `${st.name || 'Untitled'} (text)`,
      'Made a typed copy of the chart. Check the words and chord positions; the original chart was not changed.');
  }, [editor, startWritten, confirmDiscard]);

  // Reads printed music (staffs and notes) on every page, then shows what
  // was found: chords and note names to add to the page, or a new sheet with
  // chords and guitar tab.
  const readSheetMusic = useCallback(() => run('Reading the music…', async (progress) => {
    const st = editor.getState();
    if (!st.pages) return;
    const [{ readMusic }, { analyse }] = await Promise.all([import('./lib/omr.js'), import('./lib/sheet.js')]);
    const readings = [];
    for (let i = 0; i < st.pages.length; i++) {
      progress(`Reading the music on page ${i + 1} of ${st.pages.length}…`);
      await new Promise((resolve) => setTimeout(resolve, 30));
      const canvas = renderPageCanvas(st.pages[i], editor.atlases, SHEET_DPI);
      const music = readMusic(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height));
      readings.push({ pageIndex: i, scale: SHEET_DPI / 72, music, result: analyse(music) });
    }
    setDialog({ type: 'sheet', readings, pageHasChords: editor.chordList().length > 0 });
  }), [editor, run]);

  // A chord chart from a hymnal page: the verses under the music are read
  // (OCR, on a cleaned-up copy so words in a shadow read too), with a second
  // look where a tune note has no syllable, and the chords go over the words.
  // A chord chart from a hymnal page: the verses under the music are read
  // with the PaddleOCR word reader (far better than Tesseract on photos),
  // one band of words between the staffs at a time, and the chords go over
  // the words.
  const makeChordChart = useCallback(async (readings) => {
    if (!(await confirmDiscard())) return;
    setDialog(null);
    run('Reading the words…', async (progress) => {
      const st = editor.getState();
      const [{ wordReader }, { chordChart, lyricBands }] = await Promise.all([import('./lib/wordReader.js'), import('./lib/lyrics.js')]);
      progress('Getting the word reader ready…');
      const reader = await wordReader();
      const pages = [];
      for (const [n, reading] of readings.entries()) {
        const canvas = renderPageCanvas(st.pages[reading.pageIndex], editor.atlases, SHEET_DPI);
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        const tokens = [];
        const bands = lyricBands(reading.music);
        for (const [k, band] of bands.entries()) {
          progress(`Reading the words on page ${n + 1} of ${readings.length} (line ${k + 1} of ${bands.length})…`);
          const x = Math.max(0, Math.round(band.x0)), y = Math.max(0, Math.round(band.y0));
          const w = Math.min(canvas.width - x, Math.round(band.x1 - band.x0)), h = Math.min(canvas.height - y, Math.round(band.y1 - band.y0));
          if (w < 10 || h < 10) continue;
          const pixels = ctx.getImageData(x, y, w, h);
          for (const word of await reader.readWords({ data: pixels.data, width: w, height: h })) {
            const s = reading.scale;
            tokens.push({
              text: word.text, x0: (word.x0 + x) / s, x1: (word.x1 + x) / s, y0: (word.y0 + y) / s, y1: (word.y1 + y) / s,
              base: ((word.y0 + word.y1) / 2 + y) / s, line: 1000 * (band.system + 1) + word.line,
            });
          }
        }
        pages.push({ ...reading, rows: [{ base: 0, tokens }] });
      }
      const text = chordChart(pages, { title: st.name || '' });
      if (!text) return editor.set({ status: 'No verses were found under the music. “Make a chord and tab sheet” works without words.' });
      const { meta, text: body } = splitChordPro(text);
      startWritten(newWrite(meta, body), `${st.name || 'Untitled'} (chord chart)`,
        'Made a chord chart from the hymn, verse by verse. Check the words and chords against the page; the original was not changed.');
    });
  }, [editor, run, startWritten, confirmDiscard]);

  const makeTabSheet = useCallback(async (text) => {
    if (!(await confirmDiscard())) return;
    setDialog(null);
    const st = editor.getState();
    const { meta, text: body } = splitChordPro(text);
    startWritten(newWrite(meta, body), `${st.name || 'Untitled'} (chords and tab)`,
      'Made a chord and tab sheet from the printed music. Check it against the music; the original was not changed.');
  }, [editor, startWritten, confirmDiscard]);

  // Finds the chords on a chart. Text that has not been read yet is read
  // first (OCR), then every page is looked through again with the current
  // rules, chords that were spotted but not read get a closer look, and the
  // list is shown for checking. Safe to run again at any time: it updates the
  // list rather than starting over, and corrections made by hand are kept.
  const findChords = useCallback((label) => run(label, async (progress) => {
    const st = editor.getState();
    const before = editor.chordList().length;
    const rows = [];
    let read = false;
    for (let i = 0; i < st.pages.length; i++) {
      const page = st.pages[i];
      // Pages whose text has been read are skipped; OCR only fills in what is missing.
      if (!needsReading(page.pieces)) { rows.push(null); continue; }
      const { recognise } = await import('./lib/ocr.js');
      progress(`Reading text on page ${i + 1} of ${st.pages.length}… (the first time takes a little longer)`);
      rows.push(await recognise(renderPageCanvas(page, editor.atlases, OCR_DPI), OCR_DPI / 72));
      read = true;
    }
    if (read) editor.applyRecognisedText(rows);
    progress('Looking for chords…');
    const changed = editor.rescanChords();
    // Chords that were spotted but not read get a second, closer look.
    const unknown = editor.chordList().filter((c) => c.text === '?');
    if (unknown.length) {
      const { readWord } = await import('./lib/ocr.js');
      const { repairChord } = await import('./lib/textlayer.js');
      const results = new Map();
      for (const [n, entry] of unknown.entries()) {
        progress(`Taking a closer look at chord ${n + 1} of ${unknown.length}…`);
        const readings = await readWord(editor.chordPicture(entry));
        const chord = readings.map(repairChord).find(Boolean);
        const word = readings.find((r) => /^[\p{L}'’,.!?-]{3,}$/u.test(r));
        results.set(entry.key, chord ? { chord } : word ? { word } : null);
      }
      editor.settleUnknownChords(results);
    }
    const chords = editor.chordList();
    const unsure = chords.filter((c) => c.text === '?').length;
    const extra = chords.length - before;
    const news = before && !read
      ? (extra > 0 || changed.corrected || changed.removed
        ? ` ${[extra > 0 && `${extra} more than before`, changed.corrected && `${changed.corrected} corrected`, changed.removed && `${changed.removed} wrong marks removed`].filter(Boolean).join(', ')}.`
        : ' Nothing new was found.')
      : '';
    editor.set({ status: `Found ${chords.length} chords.${news}${unsure ? ` ${unsure} could not be read and are marked “?”: fix them in “Check the chords”.` : chords.length ? ' Check them before transposing.' : ''}` });
    setInspectorTab('chords');
    if (chords.length) setDialog('review');
  }), [editor, run]);
  const readText = useCallback(() => findChords('Reading text…'), [findChords]);
  const rescan = useCallback(() => findChords('Rescanning for chords…'), [findChords]);

  // `items`: also the parts of the service that are not songs, each as a card to show.
  const loadSetlist = useCallback(async (setlist, progress, { items = false } = {}) => {
    const songs = [], missing = [];
    for (const [i, name] of setlist.songs.entries()) {
      const extra = setlist.extras?.[i];
      if (extra?.item) {
        if (!items) continue;
        const write = newWrite({ title: name, artist: extra.note }), ids = { piece: 1, group: 1, page: 1 };
        songs.push({ name, item: true, note: '', pages: layoutWritten(write, ids), atlases: [], ids, write });
        continue;
      }
      if (!(await platform.library.exists(name))) { missing.push(name); continue; }
      progress(`Loading ${name}…`);
      try {
        songs.push({ name, saved: name, note: extra?.note || '', ...inKey(await loadProject((await platform.library.read(name)).data), extra?.shift || 0) });
      } catch (error) {
        throw new Error(`“${name}” could not be read. ${error.message}`);
      }
    }
    if (!songs.some((s) => !s.item)) throw new Error('None of the songs in this setlist are in the library any more.');
    if (missing.length) editor.set({ status: `Left out ${plural(missing.length, 'song')} no longer in the library: ${missing.map((m) => `“${m}”`).join(', ')}.` });
    return songs;
  }, [editor]);

  const performSetlist = useCallback((setlist) => run('Getting the songs ready…', async (progress) => {
    const songs = await loadSetlist(setlist, progress, { items: true });
    setPerform({ title: setlist.name, songs });
  }), [run, loadSetlist]);

  const setlistPdf = useCallback((setlist) => run('Building setlist…', async (progress) => {
    const data = await exportSetlistPdf(await loadSetlist(setlist, progress), progress);
    const saved = await platform.saveFile({ kind: 'pdf', suggestedName: `${setlist.name}.pdf`, data });
    if (saved) editor.set({ status: `Saved setlist PDF ${saved.name}.` });
  }), [editor, run, loadSetlist]);

  const setlistPrint = useCallback(async (setlist) => {
    let songs = null;
    await run('Building setlist…', async (progress) => { songs = await loadSetlist(setlist, progress); });
    if (songs?.length) requestPrint(songs, `Setlist “${setlist.name}”`);
  }, [run, loadSetlist, requestPrint]);

  // The running order by itself, on one page. (Square brackets would be read as chords.)
  const orderPrint = useCallback((setlist, text) => {
    const [, , ...lines] = text.replace(/\[/g, '(').replace(/\]/g, ')').split('\n');
    const ids = { piece: 1, group: 1, page: 1 };
    const small = layoutWritten(newWrite({ title: setlist.name, artist: setlistLength(setlist) }, lines.join('\n\n')), ids);
    // Big enough to read from a music stand, unless that would take another sheet.
    const big = enlarge(small, 1.5, measureText, () => ids.page++);
    const pages = big && big.pages.length === small.length ? big.pages : small;
    requestPrint([{ pages, atlases: [] }], `Running order for “${setlist.name}”`);
  }, [requestPrint]);

  // Files dropped on the window open like any other.
  useEffect(() => {
    let depth = 0;
    const files = (e) => e.dataTransfer?.types?.includes('Files');
    const enter = (e) => { if (files(e)) { e.preventDefault(); depth++; setDropping(true); } };
    const over = (e) => { if (files(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } };
    const leave = (e) => { if (files(e) && --depth <= 0) { depth = 0; setDropping(false); } };
    const drop = async (e) => {
      if (!files(e)) return;
      e.preventDefault();
      depth = 0;
      setDropping(false);
      const file = e.dataTransfer.files[0];
      if (e.dataTransfer.files.length > 1 && !editor.getState().busy) {
        await addToLibrary(platform.droppedFiles(e.dataTransfer.files));
        setDialog('library');
        return;
      }
      if (!file) return;
      if (editor.getState().busy) return editor.set({ status: 'Still finishing something else. Drop the file again in a moment.' });
      if (!OPENABLE.test(file.name)) return editor.set({ status: `“${file.name}” is not a kind of file ChartShift can open. Use a PDF, picture, ChordPro, text or ChartShift file.` });
      if (file.size > LIMITS.fileBytes) return editor.set({ status: `“${file.name}” is too large to open.` });
      const data = new Uint8Array(await file.arrayBuffer());
      if (!(await confirmDiscard())) return;
      setDialog(null);
      await loadFile({ name: file.name, data });
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => { window.removeEventListener('dragenter', enter); window.removeEventListener('dragover', over); window.removeEventListener('dragleave', leave); window.removeEventListener('drop', drop); };
  }, [editor, loadFile, confirmDiscard, addToLibrary]);

  const stepZoom = useCallback((direction) => {
    const current = editor.getState().zoom;
    const next = direction > 0
      ? ZOOM_STEPS.find((z) => z > current + 0.001) ?? current
      : [...ZOOM_STEPS].reverse().find((z) => z < current - 0.001) ?? current;
    editor.set({ zoom: next });
  }, [editor]);

  useEffect(() => { platform.setDirty(state.dirty); }, [state.dirty]);

  // If asked to, look for a newer release once, shortly after starting. It only
  // tells: nothing is downloaded until the user chooses to. Being offline, or
  // GitHub being unreachable, is not worth a message.
  useEffect(() => {
    if (!platform.update) return undefined;
    const timer = setTimeout(async () => {
      try {
        if (!(await platform.settings.get()).checkUpdatesAtStartup) return;
        const latest = await platform.update.check();
        if (latest.available) {
          setNewVersion(latest.version);
          editor.set({ status: `ChartShift ${latest.version} is available. Choose “Update available” at the top to see what is new.` });
        }
      } catch { /* try again next time the app starts */ }
    }, 2500);
    return () => clearTimeout(timer);
  }, [editor]);

  useEffect(() => {
    platform.setTitle(`${state.name ? `${state.name}${state.dirty ? ' •' : ''} – ` : ''}ChartShift`);
  }, [state.name, state.dirty]);

  // Autosave: park unsaved work where it can be recovered after a crash or power cut.
  useEffect(() => {
    if (!state.dirty || !state.pages) return undefined;
    const timer = setTimeout(() => {
      recovery.save(async () => {
        const st = editor.getState();
        const data = await saveProject({ pages: st.pages, atlases: editor.atlases, ids: editor.ids, write: st.write });
        return { meta: { name: st.name, savedAs: st.savedAs, baseVersion: st.baseVersion }, data };
      }).catch((error) => console.error('autosave failed', error));
    }, AUTOSAVE_MS);
    return () => clearTimeout(timer);
  }, [editor, recovery, state.pages, state.dirty]);

  // On start: offer back any work that was never saved; /?sample opens the sample (development).
  useEffect(() => {
    (async () => {
      const params = new URLSearchParams(location.search);
      if (params.has('sample')) {
        await openSample();
        // /?sample&ocr (smoke test): forget the sample's text and read it back with OCR.
        if (params.has('ocr')) {
          const st = editor.getState();
          const pages = st.pages.slice(0, 1).map((pg) => ({ ...pg, pieces: pg.pieces.map(({ t, tok, chord, ff, bold, ...p }) => p) }));
          editor.setDoc({ pages, atlases: editor.atlases, ids: editor.ids, name: 'OCR check', status: 'Reading…' });
          await readText();
        }
        return;
      }
      const parked = await platform.recovery.load();
      if (!parked) return;
      const back = await new Promise((resolve) => setRecovering({ name: parked.meta.name || 'Untitled song', answer: resolve }));
      setRecovering(null);
      if (back) {
        try {
          const doc = await loadProject(parked.data);
          showDoc({ ...doc, name: parked.meta.name, savedAs: parked.meta.savedAs, baseVersion: parked.meta.baseVersion, status: 'Unsaved work restored. Save it to keep it.' }, { keepRecovery: true });
          if (doc.write) setInspectorTab('write');
          editor.set({ dirty: true });
        } catch (error) {
          editor.set({ status: `The unsaved work could not be restored. ${error.message}` });
          await recovery.clear();
        }
      } else {
        await recovery.clear();
      }
    })().catch((error) => console.error(error)).finally(() => started.current.done());
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKey = (e) => {
      const tag = e.target.tagName;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      const done = () => e.preventDefault();
      const st = editor.getState();
      if (e.target.closest?.('dialog')) return;
      // Typing in a box: only Save (and the debug console) reach the app; the
      // box keeps its own copy, paste and undo.
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
        if (mod && key === 's' && st.pages && !st.busy) { done(); saveSong(e.shiftKey); }
        else if (mod && e.shiftKey && key === 'd') { done(); setDialog('debug'); }
        else if (mod && key === 'f' && st.pages) { done(); setFinding(true); }
        return;
      }
      if (st.busy) return;
      if (mod && e.shiftKey && key === 'd') { done(); setDialog('debug'); return; }
      if (mod && key === 'o') { done(); open(); return; }
      if (mod && key === 'n') { done(); startNew(); return; }
      if (mod && key === 'h') { done(); setDialog('hymns'); return; }
      if (mod && key === 'l') { done(); setDialog('library'); return; }
      if (key === 'f1' || (e.key === '?' && !mod)) { done(); setDialog('shortcuts'); return; }
      if (!st.pages) return;
      if (mod) {
        if (key === 's') { done(); saveSong(e.shiftKey); }
        else if (key === 'e') { done(); savePdf(); }
        else if (key === 'f') { done(); setFinding(true); }
        else if (key === 'p') { done(); print(); }
        else if (key === 'z') { done(); if (e.shiftKey) editor.redo(); else editor.undo(); }
        else if (key === 'y') { done(); editor.redo(); }
        // Copy, cut and paste arrive as the browser's own events (below), so
        // text from other programs can be pasted too.
        else if (key === 'd') { done(); editor.duplicateSelection(); }
        else if (key === 'a') { done(); editor.selectAll(); }
        else if (key === '=' || key === '+') { done(); stepZoom(1); }
        else if (key === '-') { done(); stepZoom(-1); }
        else if (key === '0') { done(); editor.set({ zoom: fitZoom(st.pages[st.activePage]) }); }
        return;
      }
      if (key === 'f5') { done(); performSong(); return; }
      // Leave Space/Enter alone so focused buttons keep working.
      if (key === 'delete' || (key === 'backspace' && tag !== 'BUTTON')) { done(); editor.deleteSelection(); }
      else if (key === 'escape') { if (st.tool !== 'select') editor.set({ tool: 'select' }); else editor.select([]); }
      else if (key.startsWith('arrow') && st.selection.size) {
        done();
        const step = e.shiftKey ? 10 : 1;
        const dx = key === 'arrowleft' ? -step : key === 'arrowright' ? step : 0;
        const dy = key === 'arrowup' ? -step : key === 'arrowdown' ? step : 0;
        editor.moveSelection(dx, dy);
      }
      else if (key === '.') editor.selectStep(1);
      else if (key === ',') editor.selectStep(-1);
      else if (key === '[') editor.transpose(-1);
      else if (key === ']') editor.transpose(1);
      else if (TOOL_KEYS[key]) editor.set({ tool: TOOL_KEYS[key] });
      else if (key >= '1' && key <= '5') editor.set({ level: LEVELS[Number(key) - 1] });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editor, open, saveSong, savePdf, print, stepZoom, confirmDiscard, performSong, fitZoom]);

  useCanvasMoves(workspace, editor, hasDoc);

  // Copy, cut and paste. Pieces copied in ChartShift paste as pieces; text
  // from anywhere else (a song copied from Ultimate Guitar) becomes a typed
  // song, goes into the song being typed, or lands on the page in its style.
  useEffect(() => {
    const typing = (e) => { const tag = e.target.tagName; return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target.isContentEditable || e.target.closest?.('dialog'); };
    const onCopy = (e) => {
      if (typing(e)) return;
      const st = editor.getState();
      if (!st.pages || !st.selection.size) return;
      e.preventDefault();
      editor.copy();
      // The words of what was copied, for other programs, and a mark that tells our own paste it is pieces.
      editor.clipboardText = editor.selectedText();
      e.clipboardData.setData('text/plain', editor.clipboardText);
      e.clipboardData.setData('application/x-chartshift-pieces', '1');
      if (e.type === 'cut') editor.deleteSelection();
    };
    const onPaste = (e) => {
      if (typing(e)) return;
      const st = editor.getState();
      if (st.busy) return;
      const data = e.clipboardData;
      const text = data.getData('text/plain');
      if (data.types.includes('application/x-chartshift-pieces') || (!text && editor.clipboard)) {
        e.preventDefault();
        if (st.pages) editor.paste();
        return;
      }
      if (!text.trim()) return;
      e.preventDefault();
      pasteSongText(text);
    };
    window.addEventListener('copy', onCopy);
    window.addEventListener('cut', onCopy);
    window.addEventListener('paste', onPaste);
    return () => { window.removeEventListener('copy', onCopy); window.removeEventListener('cut', onCopy); window.removeEventListener('paste', onPaste); };
  }, [editor, pasteSongText]);

  // Text boxes, or chords (even ones that are still pictures from a scan: styling re-types them).
  const selectedText = hasDoc && pages.some((page) => page.pieces.some((p) => (p.kind === 'text' || (p.kind === 'clip' && p.chord)) && selection.has(p.id)));
  const showText = hasDoc && (state.tool === 'text' || state.editing || selectedText);
  // The text tools show the style of the selected text (or the box being
  // typed in); with nothing selected, the style new text boxes will get.
  const firstSelected = hasDoc && !state.editing ? pages.flatMap((page) => page.pieces).find((p) => p.kind === 'text' && selection.has(p.id)) : null;
  const style = state.editing ? state.editing.piece : firstSelected || state.textStyle;
  const none = !selection.size;
  const inkTool = state.tool === 'highlight' || state.tool === 'pen' ? state.tool : null;

  const docState = !hasDoc ? '' : state.dirty ? 'Unsaved changes' : state.savedAs ? 'Saved in library' : 'Not saved to the library yet';

  return (
    <div className="app">
      <a className="skip-link" href="#workspace">Skip to the page</a>

      <header className="titlebar">
        {hasDoc
          ? <button type="button" className="brand" onClick={goHome} title="Back to the start screen" aria-label="ChartShift: back to the start screen"><Logo /><span>ChartShift</span></button>
          : <div className="brand"><Logo /><span>ChartShift</span></div>}
        <div className="doc">
          {hasDoc && (
            <>
              <h1 className="doc-name" title={state.name}>{state.name || 'Untitled song'}</h1>
              <span className="doc-state">{state.dirty && <span className="dot" aria-hidden="true" />}{docState}</span>
            </>
          )}
        </div>
        {newVersion && (
          <button type="button" className="btn update-note" onClick={() => setDialog('update')} title={`ChartShift ${newVersion} is available`}>
            <Icon name="update" />Update available
          </button>
        )}
        <div className="file-actions" role="toolbar" aria-label="File">
          <button type="button" className="btn" onClick={startNew} title="Write a new song from a blank page (Ctrl+N)"><Icon name="plus" />New</button>
          <button type="button" className="btn" onClick={open} title="Open a PDF, image, ChordPro file or song (Ctrl+O)"><Icon name="folder" />Open</button>
          <button type="button" className="btn" onClick={() => setDialog('library')} title="Saved songs and setlists (Ctrl+L)"><Icon name="library" />Library</button>
          <button type="button" className="btn" onClick={() => setDialog('hymns')} title="Find a hymn by title or by its number in your hymnal (Ctrl+H)" aria-label="Find a hymn"><Icon name="search" /><span className="optional">Hymns</span></button>
          <button type="button" className="btn primary" onClick={() => saveSong(false)} disabled={!hasDoc} title="Save to the library (Ctrl+S)"><Icon name="save" />Save</button>
          <button type="button" className="btn" onClick={savePdf} disabled={!hasDoc} title="Save as a PDF (Ctrl+E)" aria-label="Save as PDF"><Icon name="pdf" /><span className="optional">PDF</span></button>
          <button type="button" className="btn" onClick={print} disabled={!hasDoc} title="Print preview and print (Ctrl+P)" aria-label="Print"><Icon name="print" /><span className="optional">Print</span></button>
          <button type="button" className="btn perform-btn" onClick={performSong} disabled={!hasDoc} title="Fill the screen with the song, to play from (F5)" aria-label="Perform"><Icon name="play" /><span className="optional">Perform</span></button>
          <Menu label="More file actions" items={[
            { label: 'Save under a new name…', icon: 'save', shortcut: 'Ctrl+Shift+S', disabled: !hasDoc, onSelect: () => saveSong(true) },
            { label: 'Read sheet music…', icon: 'music', disabled: !hasDoc || !!state.write, onSelect: readSheetMusic },
            { label: 'Export as ChordPro (.cho)', icon: 'music', disabled: !hasDoc, onSelect: saveChordPro },
            { label: 'Print the words only…', icon: 'print', disabled: !hasDoc, onSelect: printWords },
            { label: 'Copy the words only', icon: 'copy', disabled: !hasDoc, onSelect: copyWords },
            { label: 'Open the sample chart', icon: 'page', onSelect: openSample },
            { label: `Colours: ${{ system: 'same as Windows', light: 'light', dark: 'dark' }[theme]}`, icon: theme === 'dark' ? 'moon' : 'sun', onSelect: () => { const next = { system: 'light', light: 'dark', dark: 'system' }[theme]; setTheme(next); setPref('theme', next); applyTheme(next); editor.set({ status: `Colours: ${{ system: 'the same as Windows', light: 'light', dark: 'dark' }[next]}.` }); } },
            { label: 'Find and replace…', icon: 'search', shortcut: 'Ctrl+F', disabled: !hasDoc, onSelect: () => setFinding(true) },
            { label: 'Keyboard and mouse…', icon: 'keyboard', shortcut: 'F1', onSelect: () => setDialog('shortcuts') },
            { label: 'Check for updates…', icon: 'update', onSelect: () => setDialog('update') },
            { label: 'Debug console…', icon: 'alert', shortcut: 'Ctrl+Shift+D', onSelect: () => setDialog('debug') },
          ]} />
        </div>
      </header>

      {hasDoc && (
        <div className="toolbar" role="toolbar" aria-label="Editing">
          <div className="cluster">
            <IconButton icon="undo" label="Undo" hint={`Undo${state.undoLabel ? `: ${state.undoLabel}` : ''} (Ctrl+Z)`} onClick={editor.undo} disabled={!state.canUndo} />
            <IconButton icon="redo" label="Redo" hint={`Redo${state.redoLabel ? `: ${state.redoLabel}` : ''} (Ctrl+Y or Ctrl+Shift+Z)`} onClick={editor.redo} disabled={!state.canRedo} />
          </div>
          <span className="divider" aria-hidden="true" />
          <Segmented label="Tool" options={TOOLS} value={state.tool} onChange={(tool) => editor.set({ tool })} />
          <Segmented label="Select by" value={state.level} onChange={(level) => editor.set({ level })} compact={narrow}
            options={LEVELS.map((id, i) => ({ id, label: id[0].toUpperCase() + id.slice(1), help: `${LEVEL_HELP[id]} (${i + 1})` }))} />
          <span className="divider" aria-hidden="true" />
          <div className="cluster">
            <IconButton icon="copy" label="Copy" hint="Copy (Ctrl+C)" disabled={none} onClick={copySelection} />
            <IconButton icon="paste" label="Paste" hint="Paste onto the current page (Ctrl+V). Text copied from a website (Ultimate Guitar) takes the page's style." onClick={pasteButton} />
            <IconButton icon="duplicate" label="Duplicate" hint="Duplicate (Ctrl+D)" onClick={editor.duplicateSelection} disabled={none} />
            <IconButton icon="trash" label="Delete" hint="Delete (Del)" onClick={editor.deleteSelection} disabled={none} />
          </div>
          <span className="divider" aria-hidden="true" />
          <KeyControl editor={editor} pages={pages} write={state.write} />
          <span className="spacer" />
          <div className="cluster">
            <IconButton icon="zoomOut" label="Zoom out" hint="Zoom out (Ctrl+-)" onClick={() => stepZoom(-1)} />
            <span className="zoom-value" aria-label={`Zoom ${Math.round(zoom * 100)} percent`}>{Math.round(zoom * 100)}%</span>
            <IconButton icon="zoomIn" label="Zoom in" hint="Zoom in (Ctrl++)" onClick={() => stepZoom(1)} />
            <IconButton icon="fit" label="Fit" hint="Fit one page to the window width (Ctrl+0)" onClick={() => editor.set({ zoom: fitZoom(pages[0]) })} />
            <IconButton icon="twoPages" label="Two pages side by side" hint="Zoom so two pages fit next to each other"
              disabled={pages.length < 2} onClick={() => editor.set({ zoom: fitTwoZoom(pages) })} />
          </div>
          <span className="divider" aria-hidden="true" />
          <IconButton icon="panel" label="Song tools panel" hint={inspectorOpen ? 'Hide the song tools panel' : 'Show the song tools panel'}
            aria-pressed={inspectorOpen} onClick={() => setInspectorOpen(!inspectorOpen)} />
        </div>
      )}

      {showText && (
        <div className="toolbar text-bar" role="toolbar" aria-label="Text box style">
          <span className="bar-title">Text</span>
          <label>Font
            <select value={style.font} onChange={(e) => editor.setTextStyle({ font: e.target.value })}>
              {FONTS.map((f) => <option key={f.css} value={f.css}>{f.label}</option>)}
            </select>
          </label>
          <label>Size
            <input type="number" min="4" max="144" step="1" value={style.size}
              onChange={(e) => { const size = Number(e.target.value); if (size >= 4 && size <= 144) editor.setTextStyle({ size }); }} />
          </label>
          <button type="button" className="btn" aria-pressed={style.bold} onClick={() => editor.setTextStyle({ bold: !style.bold })}><b>Bold</b></button>
          <button type="button" className="btn" aria-pressed={style.italic} onClick={() => editor.setTextStyle({ italic: !style.italic })}><i>Italic</i></button>
          <label>Colour
            <input type="color" value={style.color} onChange={(e) => editor.setTextStyle({ color: e.target.value })} />
          </label>
        </div>
      )}

      {hasDoc && inkTool && (
        <div className="toolbar text-bar" role="toolbar" aria-label={`${inkTool === 'pen' ? 'Pen' : 'Highlighter'} style`}>
          <span className="bar-title">{inkTool === 'pen' ? 'Pen' : 'Highlighter'}</span>
          <div className="swatches" role="radiogroup" aria-label="Colour">
            {INK_COLORS[inkTool].map(([color, label]) => (
              <button key={color} type="button" role="radio" aria-checked={state.inkStyles[inkTool].color === color} aria-label={label} title={label} style={{ backgroundColor: color }}
                onClick={() => editor.setInkStyle(inkTool, { color })} />
            ))}
          </div>
          <label>Width
            <select value={state.inkStyles[inkTool].width} onChange={(e) => editor.setInkStyle(inkTool, { width: Number(e.target.value) })}>
              {INK_WIDTHS[inkTool].map(([w, label]) => <option key={w} value={w}>{label}</option>)}
            </select>
          </label>
          <span className="muted">Hold Shift for a straight line. The marks print too.</span>
          <span className="spacer" />
          <button type="button" className="btn" onClick={editor.clearInk}><Icon name="trash" />Remove all marks</button>
        </div>
      )}

      <div className="body">
        {hasDoc && finding && <FindBar editor={editor} pages={pages} write={state.write} onClose={() => { setFinding(false); document.querySelectorAll('.sheet canvas')[editor.getState().activePage]?.focus({ preventScroll: true }); }} />}
        <main className="workspace" id="workspace" tabIndex={-1} ref={workspace} aria-busy={!!busy}>
          {hasDoc ? (
            pages.map((page, index) => (
              <PageView key={page.id} editor={editor} state={state} page={page} index={index} pageCount={pages.length}
                onMenu={({ at, ...spot }) => setMenu({ at, items: pageMenuItems(editor, { ...spot, onCopy: copySelection, onPaste: pasteButton }) })} />
            ))
          ) : (
            <HomeView refresh={dialog} onOpenSong={openFromLibrary} onSample={openSample} onPerform={performSetlist}
              onAction={(id) => { if (id === 'open') open(); else if (id === 'write') startNew(); else setDialog(id); }} />
          )}
        </main>
        {hasDoc && inspectorOpen && (
          <Inspector editor={editor} state={state} tab={inspectorTab} onTab={setInspectorTab}
            onReadText={readText} onReview={() => setDialog('review')} onRescan={rescan} onPdf={savePdf} onPrint={print} onChordPro={saveChordPro} onConvert={convertToText} onReadMusic={readSheetMusic} onShapes={() => setDialog('shapes')} />
        )}
      </div>

      <footer className="statusbar">
        <span role="status" aria-live="polite">{busy && <span className="spinner" aria-hidden="true" />}{busy || state.status}</span>
        {hasDoc && <span className="hint">Drag onto another page to move pieces there · Shift-drag: straight line · Alt-drag: no snapping · Arrows: nudge</span>}
      </footer>

      {dialogType === 'library' && (
        <LibraryDialog onClose={() => setDialog(null)} onOpenSong={openFromLibrary}
          onRenamed={(from, to) => { if (editor.getState().savedAs === from) editor.set({ savedAs: to, name: to }); }}
          onSetlistPdf={(s) => { setDialog(null); setlistPdf(s); }}
          onSetlistPrint={(s) => { setDialog(null); setlistPrint(s); }}
          onOrderPrint={(s, text) => orderPrint(s, text)}
          onPerform={(s) => { setDialog(null); performSetlist(s); }}
          onAddFiles={async () => { const files = await platform.pickFiles(); return files.length ? addToLibrary(files) : ''; }}
          notify={(status) => editor.set({ status })} />
      )}
      {dialogType === 'sheet' && (
        <SheetMusicDialog readings={dialog.readings} title={state.name || ''} pageHasChords={dialog.pageHasChords} onClose={() => setDialog(null)}
          onAdd={(options) => { setDialog(null); editor.addSheetLabels(dialog.readings, options); }}
          onMakeSheet={makeTabSheet} onMakeChart={() => makeChordChart(dialog.readings)} />
      )}
      {dialogType === 'update' && (
        <UpdateDialog unsaved={state.dirty} onClose={() => setDialog(null)} onChecked={(latest) => setNewVersion(latest.available ? latest.version : null)} />
      )}
      {dialogType === 'newSong' && <NewSongDialog onCreate={newSong} onClose={() => setDialog(null)} />}
      {dialogType === 'hymns' && <HymnDialog onOpen={openHymn} onClose={() => setDialog(null)} />}
      {dialogType === 'shortcuts' && <ShortcutsDialog onClose={() => setDialog(null)} />}
      {dialogType === 'debug' && <DebugDialog editor={editor} onClose={() => setDialog(null)} />}
      {dialogType === 'shapes' && <ChordShapesDialog names={editor.chordNames()} onClose={() => setDialog(null)} />}
      {dialogType === 'review' && <ChordReviewDialog editor={editor} onClose={() => setDialog(null)} />}
      {dialogType === 'saveName' && (
        <NameDialog title="Save song" label="Song name" initial={state.name || 'Untitled'} action="Save to library"
          onClose={() => { setDialog(null); settleSave(false); }}
          onSubmit={async (name) => {
            setDialog(null);
            await writeSong(name, { expect: name === state.savedAs ? state.baseVersion : null });
          }} />
      )}
      {dialogType === 'conflict' && (
        <ConflictDialog conflict={dialog.conflict} onClose={() => { setDialog(null); settleSave(false); }}
          onChoose={(onConflict) => { setDialog(null); writeSong(dialog.conflict.name, { expect: dialog.expect, onConflict }); }} />
      )}
      {dialogType === 'print' && (
        <PrintPreviewDialog docs={dialog.docs} onClose={() => setDialog(null)}
          onPrint={(choice) => { setDialog(null); printDocs(dialog.docs, choice, dialog.label); }} />
      )}

      {recovering && <RecoverDialog name={recovering.name} onAnswer={recovering.answer} />}
      {asking && <UnsavedDialog name={asking.name} onAnswer={asking.answer} />}
      {menu && <ContextMenu x={menu.at.x} y={menu.at.y} label="Page menu" items={menu.items} onClose={closeMenu} />}
      {perform && <PerformView title={perform.title} songs={perform.songs} onClose={() => setPerform(null)} />}
      {dropping && <div className="drop-veil" aria-hidden="true"><div><Icon name="folder" size={36} />Drop to open</div></div>}

      {busy && (
        <div className="busy" aria-hidden="true">
          <div className="busy-card"><span>{busy}</span><div className="progress" /></div>
        </div>
      )}
    </div>
  );
}
