// Test harness, only active when an environment variable asks for it:
//   CHARTSHIFT_SMOKE=<png path>  run the smoke checks and print a JSON report
//   CHARTSHIFT_SHOTS=<folder>    capture screenshots of the main screens
// Both drive the real app against throwaway folders (see main.cjs).
const { app, BrowserWindow, dialog: systemDialog } = require('electron');
const path = require('path');
const fs = require('fs/promises');

// A 1x1 white PNG, for print tests.
const DOT_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Capturing the window occasionally fails for a moment (for example while the
// window is covered); a short retry is enough.
async function capture(win) {
  for (let attempt = 0; ; attempt++) {
    try { return (await win.webContents.capturePage()).toPNG(); } catch (error) {
      if (attempt >= 4) throw error;
      await sleep(400);
    }
  }
}

function whenSampleOpens(win, run) {
  const fail = setTimeout(() => { console.error('HARNESS FAIL: sample did not open'); app.exit(1); }, 60000);
  let started = false;
  win.on('page-title-updated', async (_e, title) => {
    if (started || !title.startsWith('Sample chart')) return;
    started = true;
    clearTimeout(fail);
    try {
      await sleep(500);
      await run();
      app.exit(0);
    } catch (error) {
      console.error('HARNESS FAIL:', error);
      app.exit(1);
    }
  });
}

function runSmoke(win, { output, withPrintWindow, preload, pretendVersion, openFromExplorer }) {
  whenSampleOpens(win, async () => {
    await fs.writeFile(output, await capture(win));
    const page = (code) => win.webContents.executeJavaScript(code);
    // Each finished check is named as it happens, so a run that hangs shows where.
    const started = Date.now();
    const reached = (name) => console.error(`SMOKE STEP ${((Date.now() - started) / 1000).toFixed(1)}s ${name}`);
    win.webContents.on('console-message', (e) => { if (String(e.message).startsWith('SMOKE STEP ')) reached(e.message.slice(11)); });
    const results = await page(`(async () => { try {
      const lib = window.chartshift.library, rec = window.chartshift.recovery;
      const bytes = new Uint8Array([80, 75, 5, 6]), other = new Uint8Array([80, 75, 5, 6, 1]), third = new Uint8Array([80, 75, 5, 6, 2]);
      const found = { status: document.querySelector('[role=status]').textContent };
      const out = new Proxy(found, { set: (all, key, value) => { all[key] = value; console.log('SMOKE STEP ' + key); return true; } });

      // Library basics.
      const first = await lib.write('Smoke song', bytes);
      await lib.rename('Smoke song', 'Smoke song 2');
      await lib.saveSetlist('Smoke set', ['Smoke song 2']);
      const read = await lib.read('Smoke song 2');
      out.library = { readBack: read.data.length, sameVersion: read.version === first.version };

      // Sync conflicts: a stale editor must not overwrite a newer version.
      const mine = await lib.write('Shared', bytes);                                   // PC A saves
      const theirs = await lib.write('Shared', other, { expect: mine.version });       // PC B saves a newer one
      const stale = await lib.write('Shared', third, { expect: mine.version });        // PC A saves again, unaware
      const afterAsk = await lib.read('Shared');
      const replaced = await lib.write('Shared', third, { expect: mine.version, onConflict: 'replace' });
      const kept = await lib.read(replaced.kept[0]);
      const copy = await lib.write('Shared', bytes, { expect: mine.version, onConflict: 'copy' });
      const copy2 = await lib.write('Shared', other, { expect: mine.version, onConflict: 'copy' });
      const clash = await lib.write('Shared', bytes);                                  // a new song reusing the name
      out.conflict = {
        detected: stale.conflict && stale.conflict.reason,
        untouched: afterAsk.version === theirs.version,
        keptName: replaced.kept[0], keptIsTheirs: kept.version === theirs.version,
        copyName: copy.name, copyLeftOriginal: (await lib.read('Shared')).version === replaced.version,
        copiesDistinct: copy.name !== copy2.name && (await lib.read(copy.name)).version !== (await lib.read(copy2.name)).version,
        sameNameDetected: clash.conflict && clash.conflict.reason,
      };
      out.songs = (await lib.list()).songs.map((s) => s.name);

      // Recovery.
      await rec.save({ name: 'x', baseVersion: 'abc' }, bytes);
      const parked = await rec.load();
      await rec.clear();
      out.recovery = { name: parked && parked.meta.name, baseVersion: parked && parked.meta.baseVersion, cleared: (await rec.load()) === null };

      // Content security policy and protocol containment.
      out.csp = (await fetch('index.html')).headers.get('content-security-policy');
      try { new Function('return 1')(); out.evalBlocked = false; } catch { out.evalBlocked = true; }
      out.inlineScriptBlocked = await new Promise((resolve) => {
        window.__inline = false;
        const s = document.createElement('script');
        s.textContent = 'window.__inline = true';
        document.head.appendChild(s);
        setTimeout(() => resolve(window.__inline === false), 50);
      });
      const status = async (url) => { try { return (await fetch(url)).status; } catch { return 'blocked'; } };
      out.traversal = [await status('app://chartshift/..%2f..%2fpackage.json'), await status('app://chartshift/%2e%2e%5c%2e%2e%5cpackage.json'), await status('app://chartshift/..%2felectron%2fmain.cjs')];
      out.remoteFetch = await status('https://example.com/');
      out.popup = window.open('https://example.com/') === null;

      // Accessibility of the shell: names, menu, tabs and dialog focus.
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const named = (el) => (el.getAttribute('aria-label') || el.textContent || '').trim().length > 0;
      const labelled = (el) => !!(el.getAttribute('aria-label') || el.closest('label') || (el.id && document.querySelector('label[for="' + el.id + '"]')));
      const key = (el, k) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
      const a11y = {};
      a11y.unnamedButtons = [...document.querySelectorAll('button')].filter((el) => !named(el)).length;
      a11y.unlabelledFields = [...document.querySelectorAll('input, select, textarea')].filter((el) => !labelled(el)).length;
      a11y.headings = [...document.querySelectorAll('h1')].length;
      const more = document.querySelector('[aria-haspopup=menu]');
      more.click(); await sleep(100);
      const items = [...document.querySelectorAll('[role=menuitem]')];
      a11y.menuFocusesFirstItem = document.activeElement === items.find((i) => !i.disabled);
      key(document.activeElement, 'ArrowDown');
      a11y.menuArrowMoves = document.activeElement === items.filter((i) => !i.disabled)[1];
      key(document.activeElement, 'Escape'); await sleep(100);
      a11y.menuEscapeCloses = !document.querySelector('[role=menu]') && document.activeElement === more && more.getAttribute('aria-expanded') === 'false';
      const tabs = [...document.querySelectorAll('.inspector [role=tab]')];
      const at = tabs.findIndex((t) => t.getAttribute('aria-selected') === 'true');
      tabs[at].focus(); key(tabs[at], 'ArrowRight'); await sleep(100);
      const now = [...document.querySelectorAll('.inspector [role=tab]')];
      const next = now[(at + 1) % now.length];
      a11y.tabsArrow = next.getAttribute('aria-selected') === 'true' && document.activeElement === next && now[at].tabIndex === -1
        && now.filter((t) => t.tabIndex === 0).length === 1 && !!document.getElementById(next.getAttribute('aria-controls'));
      const opener = [...document.querySelectorAll('.file-actions button')].find((b) => b.textContent.trim() === 'Library');
      opener.focus(); opener.click(); await sleep(400);
      const dialog = document.querySelector('dialog[open]');
      a11y.dialogModal = !!dialog && dialog.matches(':modal') && dialog.contains(document.activeElement) && !!document.getElementById(dialog.getAttribute('aria-labelledby'));
      a11y.dialogUnnamed = dialog ? [...dialog.querySelectorAll('button')].filter((el) => !named(el)).length + [...dialog.querySelectorAll('input, select')].filter((el) => !labelled(el)).length : -1;
      dialog.dispatchEvent(new Event('cancel', { cancelable: true })); await sleep(300);
      a11y.dialogClosesAndRestoresFocus = !document.querySelector('dialog[open]') && document.activeElement === opener;
      out.a11y = a11y;

      // Sections from the sample's "[Verse 1]" style headings.
      const press = (name, scope = document) => [...scope.querySelectorAll('button, [role=tab]')].find((el) => (el.getAttribute('aria-label') || el.textContent.trim()) === name).click();
      press('Sections'); await sleep(150);
      press('Find sections from headings'); await sleep(150);
      out.sections = [__editor.sectionList(0).map((s) => s.label), __editor.sectionList(1).map((s) => s.label)];

      // Two pages fit next to each other.
      press('Two pages side by side'); await sleep(400);
      const sheets = () => [...document.querySelectorAll('.sheet canvas')];
      const [left, right] = sheets().map((c) => c.getBoundingClientRect());
      out.sideBySide = Math.abs(left.top - right.top) < 2 && right.left > left.right && right.right <= document.getElementById('workspace').getBoundingClientRect().right;

      // Dragging a line from page 1 and dropping it on page 2 moves it there.
      __editor.set({ level: 'line', tool: 'select' });
      __editor.select([]);
      const zoom = __editor.getState().zoom;
      const grab = __editor.getState().pages[0].pieces.find((q) => q.y > 170 && q.y < 182);
      const lineIds = __editor.getState().pages[0].pieces.filter((q) => q.line === grab.line).map((q) => q.id);
      const fire = (type, x, y) => sheets()[0].dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, pointerId: 1 }));
      const from = sheets()[0].getBoundingClientRect(), to = sheets()[1].getBoundingClientRect();
      const startX = from.left + (grab.x + grab.w / 2) * zoom, startY = from.top + (grab.y + grab.h / 2) * zoom;
      const dropX = to.left + 300 * zoom, dropY = to.top + 400 * zoom;
      fire('pointerdown', startX, startY);
      fire('pointermove', startX + 10, startY + 10);
      fire('pointermove', dropX, dropY);
      const preview = __editor.transient.cross;
      fire('pointerup', dropX, dropY);
      const after = __editor.getState();
      const landed = after.pages[1].pieces.find((q) => q.id === grab.id);
      out.dragAcrossPages = {
        previewed: !!preview && preview.from === 0 && preview.to === 1,
        leftPageOne: lineIds.every((id) => !after.pages[0].pieces.some((q) => q.id === id)),
        arrivedOnPageTwo: lineIds.every((id) => after.pages[1].pieces.some((q) => q.id === id)),
        underPointer: !!landed && Math.abs(landed.x + landed.w / 2 - 300) < 1 && Math.abs(landed.y + landed.h / 2 - 400) < 1,
        status: after.status,
      };
      __editor.undo();
      out.dragUndone = lineIds.every((id) => __editor.getState().pages[0].pieces.some((q) => q.id === id));

      // Print preview: one sheet per page, actually drawn, and it follows the paper choice.
      const inked = (canvas) => {
        const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
        for (let i = 0; i < data.length; i += 4) if (data[i] < 128) return true;
        return false;
      };
      const previewCanvases = () => [...document.querySelectorAll('.sheet-preview canvas')];
      const aspect = (c) => (c.width > c.height ? 'landscape' : 'portrait');
      const preview1 = {};
      press('Print'); await sleep(500);
      preview1.title = document.querySelector('dialog[open] h2').textContent;
      preview1.sheets = previewCanvases().length;
      preview1.drawn = previewCanvases().every(inked);
      preview1.captions = previewCanvases().map((c) => c.getAttribute('aria-label'));
      preview1.unnamed = [...document.querySelectorAll('dialog[open] button')].filter((el) => !named(el)).length + [...document.querySelectorAll('dialog[open] input, dialog[open] select')].filter((el) => !labelled(el)).length;
      preview1.ownSizeChosen = document.querySelector('dialog[open] input[type=radio]').checked;
      press('Cancel', document.querySelector('dialog[open]')); await sleep(300);
      // With one landscape page the preview offers one paper size, and switching shows the difference.
      const both = __editor.getState().pages;
      __editor.commit([both[0], { ...both[1], w: 792, h: 612 }], { status: 'page 2 landscape' });
      press('Print'); await sleep(500);
      const radios = [...document.querySelectorAll('dialog[open] input[type=radio]')];
      preview1.mixedDefaultsToOnePaper = radios[1].checked;
      preview1.fitted = previewCanvases().map(aspect);
      preview1.fittedCaption = previewCanvases()[1].getAttribute('aria-label');
      radios[0].click(); await sleep(300);
      preview1.ownSize = previewCanvases().map(aspect);
      preview1.stillDrawn = previewCanvases().every(inked);
      press('Cancel', document.querySelector('dialog[open]')); await sleep(300);
      preview1.closed = !document.querySelector('dialog[open]');
      __editor.undo();
      out.printPreview = preview1;

      // Rescan for chords: forget which words are chords (the text stays), then find them again.
      const rs = {};
      const noMarks = __editor.getState().pages.map((pg) => ({ ...pg, pieces: pg.pieces.map(({ chord, ...q }) => q) }));
      __editor.commit(noMarks, { status: 'marks cleared' });
      rs.before = __editor.chordList().length;
      press('Chords'); await sleep(150);
      press('Rescan for chords');
      for (let i = 0; i < 100 && (__editor.getState().busy || __editor.getState().status === 'marks cleared'); i++) await sleep(100);
      await sleep(300);
      rs.after = __editor.chordList().map((c) => c.text).join(' ');
      rs.status = __editor.getState().status;
      rs.review = document.querySelector('dialog[open] h2')?.textContent;
      document.querySelector('dialog[open]')?.dispatchEvent(new Event('cancel', { cancelable: true })); await sleep(300);
      press('Rescan for chords');
      for (let i = 0; i < 100 && (__editor.getState().busy || !/Nothing new/.test(__editor.getState().status)); i++) await sleep(100);
      rs.again = __editor.getState().status;
      document.querySelector('dialog[open]')?.dispatchEvent(new Event('cancel', { cancelable: true })); await sleep(300);
      out.rescan = rs;

      // Songwriting: start a new song, type it, and use the writing tools.
      window.confirm = () => true; // "discard changes?" would otherwise wait for a person
      const setValue = (el, value) => {
        const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
        el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
      };
      const S = () => __editor.getState();
      const pageText = () => S().pages.flatMap((pg) => pg.pieces.filter((q) => q.kind === 'text').sort((x, y) => x.y - y.y || x.x - y.x).map((q) => q.text));
      const w = {};
      press('New'); await sleep(300);
      w.dialog = document.querySelector('dialog[open] h2').textContent;
      setValue(document.querySelector('dialog[open] input[type=text]'), 'Morning Song');
      await sleep(50);
      document.querySelector('dialog[open] form').requestSubmit(); await sleep(400);
      w.tab = document.querySelector('.inspector [role=tab][aria-selected=true]').textContent.trim();
      w.name = S().name;
      w.blankPage = pageText();
      const area = document.querySelector('.write-box textarea');
      setValue(area, 'Verse 1\\n[G]Morning light is [C]on the hills\\n[Em]Every shadow [D]fades\\n\\nChorus\\n[C]Lift it [G]up, let it ring'); await sleep(200);
      w.pageAfterTyping = pageText();
      w.chordPieces = S().pages[0].pieces.filter((q) => q.chord).map((q) => q.text);
      w.sectionsOnPage = __editor.sectionList(0).map((x) => x.label);
      w.syllables = [...document.querySelectorAll('.syllables span')].map((x) => x.textContent);
      w.palette = [...document.querySelectorAll('.palette button')].map((x) => x.textContent);
      // A palette button puts its chord in at the cursor.
      area.focus(); area.setSelectionRange(area.value.length, area.value.length);
      document.querySelectorAll('.palette button')[4].click(); await sleep(200);
      w.inserted = S().write.text.endsWith('[D]');
      // Chord diagrams.
      setValue([...document.querySelectorAll('.inspector select')].find((x) => [...x.options].some((o) => o.textContent === 'Ukulele')), 'guitar'); await sleep(200);
      w.diagrams = S().pages[0].pieces.filter((q) => q.kind === 'diagram').map((q) => q.chord);
      // Drafts.
      [...document.querySelectorAll('details.more summary')].find((x) => x.textContent.startsWith('Drafts')).click(); await sleep(100);
      document.querySelector('.inspector form').requestSubmit(); await sleep(150);
      w.draftSaved = S().write.drafts.map((d) => d.name);
      // Transposing a written song rewrites its text and its key.
      __editor.transpose(2); await sleep(100);
      w.transposed = [S().write.text.split('\\n')[1], S().write.meta.key];
      __editor.restoreDraft(0); await sleep(100);
      w.restored = [S().write.text.split('\\n')[1], S().write.meta.key, S().write.drafts.map((d) => d.name)];
      // Structure: move the chorus before the verse.
      press('Sections'); await sleep(150);
      w.structure = [...document.querySelectorAll('.section-row strong')].map((x) => x.textContent);
      press('Move Chorus earlier'); await sleep(150);
      w.reordered = S().write.text.split('\\n')[0] + ' / ' + __editor.sectionList(0).map((x) => x.label).join(',');
      // Save, reopen from the library, and the song is still a written song.
      press('Save'); await sleep(300);
      document.querySelector('dialog[open] form').requestSubmit(); await sleep(1200);
      w.savedAs = S().savedAs;
      const textBefore = S().write.text;
      press('Library'); await sleep(400);
      press('Open Morning Song', document.querySelector('dialog[open]')); await sleep(1500);
      w.reopened = { write: !!S().write, sameText: S().write && S().write.text === textBefore, title: S().write && S().write.meta.title, drafts: S().write && S().write.drafts.length, diagrams: S().write && S().write.diagrams, tab: document.querySelector('.inspector [role=tab][aria-selected=true]').textContent.trim(), diagramPieces: S().pages[0].pieces.filter((q) => q.kind === 'diagram').length };
      w.unnamed = [...document.querySelectorAll('button')].filter((el) => !named(el)).length + [...document.querySelectorAll('input, select, textarea')].filter((el) => !labelled(el)).length;
      // Two columns fit a long song on fewer pages.
      press('Write'); await sleep(150);
      const verse = 'Verse\\n[G]Morning light is [C]on the hills again and the song goes on a long while yet\\n[Em]Every shadow [D]fades';
      __editor.setWrite({ text: Array.from({ length: 16 }, () => verse).join('\\n\\n') }); await sleep(200);
      const cols = { onePages: S().pages.length };
      setValue([...document.querySelectorAll('.inspector select')].find((x) => [...x.options].some((o) => o.textContent === 'One column')), '2'); await sleep(250);
      const laid = S().pages;
      cols.twoPages = laid.length;
      cols.rightColumnUsed = laid[0].pieces.some((q) => q.kind === 'text' && q.x > 300);
      cols.insidePage = laid.every((pg) => pg.pieces.every((q) => q.x >= 50 && q.x + q.w <= pg.w - 40 && q.y + q.h <= pg.h - 40));
      cols.wrapped = !laid.some((pg) => pg.pieces.some((q) => q.kind === 'text' && /goes on a long while yet/.test(q.text) && /Morning light/.test(q.text)));
      cols.allWordsKept = laid.flatMap((pg) => pg.pieces.filter((q) => q.kind === 'text' && !q.chord).map((q) => q.text)).join(' ').match(/Morning light is on the hills again and the song goes on a long while yet/g)?.length || laid.flatMap((pg) => pg.pieces.filter((q) => q.kind === 'text' && !q.chord).map((q) => q.text)).join(' ').replace(/\\s+/g, ' ').match(/Morning light is on the hills again and the song goes on a long while yet/g)?.length;
      cols.chords = laid.flatMap((pg) => pg.pieces.filter((q) => q.kind === 'text' && q.chord)).length;
      cols.saved = S().write.columns;
      out.columns = cols;
      await window.chartshift.library.remove('Morning Song').catch(() => {});
      out.writing = w;

      // The app asks for no devices: the camera and the microphone are both refused.
      const ask = async (constraints) => { try { const stream = await navigator.mediaDevices.getUserMedia(constraints); stream.getTracks().forEach((t) => t.stop()); return 'granted'; } catch (e) { return e.name; } };
      out.devices = { camera: await ask({ video: true }), microphone: await ask({ audio: true }) };

      // Updates: the real check against GitHub (this needs the internet), and the window for it.
      const u = {};
      try {
        const latest = await window.chartshift.update.check();
        u.check = { latest: latest.latest || latest.version, current: latest.current, available: latest.available, name: latest.name, size: latest.size, hidesUrl: !('url' in latest) && !('sha256' in latest) };
      } catch (error) { u.check = { offline: String(error.message) }; }
      u.downloadRefusedWhenCurrent = await window.chartshift.update.download().then(() => 'downloaded', (e) => e.message);
      u.installRefusedWithoutDownload = await window.chartshift.update.install().then(() => 'started', (e) => e.message);
      more.click(); await sleep(150);
      [...document.querySelectorAll('[role=menuitem]')].find((x) => x.textContent.includes('Check for updates')).click();
      for (let i = 0; i < 60 && !document.querySelector('dialog[open] .update-result'); i++) await sleep(250);
      u.title = document.querySelector('dialog[open] h2')?.textContent;
      u.shown = document.querySelector('dialog[open] .update-result')?.textContent;
      u.unnamed = [...document.querySelectorAll('dialog[open] button')].filter((el) => !named(el)).length;
      document.querySelector('dialog[open]')?.dispatchEvent(new Event('cancel', { cancelable: true })); await sleep(300);
      // The start-up setting is off unless switched on, and is remembered.
      u.settingDefault = (await window.chartshift.settings.get()).checkUpdatesAtStartup;
      u.settingOn = (await window.chartshift.settings.set({ checkUpdatesAtStartup: true })).checkUpdatesAtStartup;
      u.settingIgnoresJunk = JSON.stringify(await window.chartshift.settings.set({ checkUpdatesAtStartup: 'yes', libraryDir: 'C:/somewhere/else' }));
      u.settingOff = (await window.chartshift.settings.set({ checkUpdatesAtStartup: false })).checkUpdatesAtStartup;
      u.noteWhenOff = !!document.querySelector('.update-note');
      out.updates = u;
      return found;
    } catch (error) { return { pageError: String(error && error.stack || error) }; } })()`);
    if (results.pageError) throw new Error('in-page checks failed: ' + results.pageError);
    const report = new Proxy(results, { set: (all, key, value) => { all[key] = value; reached(key); return true; } });

    // Sheet music: a chord chart has no staffs to read; an engraved hymn
    // (handed in by the smoke run) gives chords, note names and guitar tab.
    const sheetPng = process.env.CHARTSHIFT_SHEET ? (await fs.readFile(process.env.CHARTSHIFT_SHEET)).toString('base64') : '';
    report.sheet = await page(`(async () => { try {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const S = () => __editor.getState();
      const idle = async () => { await sleep(100); for (let i = 0; i < 1200 && document.querySelector('.busy'); i++) await sleep(50); await sleep(250); };
      const dialog = () => document.querySelector('dialog[open]');
      const press = (name, scope = document) => { const el = [...scope.querySelectorAll('button, [role=tab], [role=menuitem]')].find((x) => (x.getAttribute('aria-label') || x.textContent.trim()) === name); if (!el) throw new Error('no control named ' + name); el.click(); };
      const menu = async (item) => { press('More file actions'); await sleep(200); press(item); await idle(); };
      const named = (el) => (el.getAttribute('aria-label') || el.textContent || '').trim().length > 0;
      const labelled = (el) => !!(el.getAttribute('aria-label') || el.closest('label') || (el.id && document.querySelector('label[for="' + el.id + '"]')));
      window.confirm = () => true;
      const r = {};
      await menu('Open the sample chart');
      await menu('Read sheet music…');
      r.empty = { title: dialog()?.querySelector('h2')?.textContent, text: dialog()?.querySelector('.fact')?.textContent };
      press('Close', dialog()); await sleep(250);
      const png = ${JSON.stringify(sheetPng)};
      if (!png) return r;
      await window.__openFile('Old Hundredth.png', Uint8Array.from(atob(png), (c) => c.charCodeAt(0)));
      await idle();
      r.pages = S().pages.length;
      await menu('Read sheet music…');
      const d = dialog();
      r.summary = d.querySelector('.fact')?.textContent;
      r.lines = [...d.querySelectorAll('.sheet-lines li')].map((li) => li.textContent);
      r.preview = d.querySelector('.tab-preview')?.textContent || '';
      r.boxes = [...d.querySelectorAll('input[type=checkbox]')].map((x) => x.checked);
      r.unnamed = [...d.querySelectorAll('button')].filter((el) => !named(el)).length + [...d.querySelectorAll('input')].filter((el) => !labelled(el)).length;
      press('Add to the page', d); await sleep(300);
      const texts = () => S().pages[0].pieces.filter((p) => p.kind === 'text');
      r.chords = texts().filter((p) => p.chord).map((p) => p.text);
      r.notes = texts().filter((p) => !p.chord).map((p) => p.text);
      r.status = document.querySelector('[role=status]').textContent;
      __editor.transpose(2); await sleep(200);
      r.transposed = texts().filter((p) => p.chord).map((p) => p.text);
      await menu('Read sheet music…');
      press('Make a chord and tab sheet', dialog()); await idle();
      const st = S();
      r.written = !!st.write;
      r.name = st.name;
      r.tabBlocks = (st.write.text.match(/\\{start_of_tab/g) || []).length;
      const pieces = st.pages[0].pieces.filter((p) => p.kind === 'text');
      const strings = pieces.filter((p) => /^[eBGDAE]\\|/.test(p.text)).slice(0, 6);
      r.strings = strings.map((p) => p.text.slice(0, 2));
      r.stringsLinedUp = strings.length === 6 && strings.every((p) => Math.abs(p.x - strings[0].x) < 0.01 && /Courier/.test(p.font) && p.w === strings[0].w);
      r.sheetChords = pieces.filter((p) => p.chord).length;
      // The chord chart: the verse under the music, read, with chords over the words.
      await window.__openFile('Old Hundredth.png', Uint8Array.from(atob(png), (c) => c.charCodeAt(0)));
      await idle();
      await menu('Read sheet music…');
      press('Make a chord chart', dialog());
      await idle();
      r.chartName = S().name;
      r.chart = (S().write && S().write.text) || '';
      r.chartStatus = document.querySelector('[role=status]').textContent;
      return r;
    } catch (error) { return { pageError: String(error && error.stack || error) }; } })()`);
    if (report.sheet.pageError) throw new Error('sheet music checks failed: ' + report.sheet.pageError);

    // The free hymn library: find a hymn by title, open it, add a hymnal
    // from its index, and find a song by its number.
    report.hymns = await page(`(async () => { try {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const dialog = () => document.querySelector('dialog[open]');
      const press = (name, scope = document) => { const el = [...scope.querySelectorAll('button')].find((x) => (x.getAttribute('aria-label') || x.textContent.trim()) === name); if (!el) throw new Error('no control named ' + name); el.click(); };
      const type = (el, value) => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); };
      const named = (el) => (el.getAttribute('aria-label') || el.textContent || '').trim().length > 0;
      const labelled = (el) => !!(el.getAttribute('aria-label') || el.closest('label') || (el.id && document.querySelector('label[for="' + el.id + '"]')));
      window.confirm = () => true;
      const r = {};
      press('Find a hymn'); await sleep(1500);
      r.count = dialog().querySelector('[role=status]').textContent;
      r.focus = document.activeElement.type;
      type(dialog().querySelector('input[type=search]'), 'amazing grace'); await sleep(300);
      r.found = [...dialog().querySelectorAll('.hymn-results .name')].map((el) => el.firstChild.textContent);
      r.unnamed = [...dialog().querySelectorAll('button')].filter((el) => !named(el)).length + [...dialog().querySelectorAll('input, select, textarea')].filter((el) => !labelled(el)).length;
      dialog().querySelector('.hymn-results button').click(); await sleep(800);
      r.name = __editor.getState().name;
      r.chart = (__editor.getState().write && __editor.getState().write.text) || '';
      press('Find a hymn'); await sleep(800);
      press('Add a hymnal…', dialog()); await sleep(300);
      type(dialog().querySelector('input[type=text]'), 'Church Hymnal');
      type(dialog().querySelector('textarea'), 'Amazing Grace ...... 209' + String.fromCharCode(10) + "I'll Fly Away 46");
      await sleep(100);
      press('Read the index', dialog()); await sleep(500);
      r.read = dialog().querySelector('[role=status]').textContent;
      r.addUnnamed = [...dialog().querySelectorAll('button')].filter((el) => !named(el)).length + [...dialog().querySelectorAll('input, select, textarea')].filter((el) => !labelled(el)).length;
      press('Save hymnal', dialog()); await sleep(600);
      type(dialog().querySelector('input[type=search]'), '209'); await sleep(300);
      r.byNumber = [...dialog().querySelectorAll('.hymn-results li')].map((li) => li.textContent);
      r.saved = await window.chartshift.library.readHymnals();
      press('Close Find a hymn', dialog()); await sleep(300);
      return r;
    } catch (error) { return { pageError: String(error && error.stack || error) }; } })()`);
    if (report.hymns.pageError) throw new Error('hymn library checks failed: ' + report.hymns.pageError);

    // What went wrong at church (December 2026): chords changed one by one
    // in Check the chords must change on the page and be saved; all the
    // chords can be selected and made bold; text pasted from Ultimate Guitar
    // takes the page's style; Ctrl+S works while typing; the debug console opens.
    report.church = await page(`(async () => { try {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const S = () => __editor.getState();
      const idle = async () => { await sleep(100); for (let i = 0; i < 600 && document.querySelector('.busy'); i++) await sleep(50); await sleep(250); };
      const dialog = () => document.querySelector('dialog[open]');
      const press = (name, scope = document) => { const el = [...scope.querySelectorAll('button, [role=tab], [role=menuitem]')].find((x) => (x.getAttribute('aria-label') || x.textContent.trim()) === name); if (!el) throw new Error('no control named ' + name); el.click(); };
      const menu = async (item) => { press('More file actions'); await sleep(200); press(item); await idle(); };
      const type = (el, value) => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); };
      const key = (k, mods = {}, target = window) => target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...mods }));
      window.confirm = () => true;
      const r = {};
      await menu('Open the sample chart');
      // Check the chords: change the first chord to A and save the song.
      press('Chords'); await sleep(200);
      press('Check the chords…'); await sleep(400);
      const boxes = dialog().querySelectorAll('input');
      r.firstWas = __editor.chordList()[0].text;
      type(boxes[1], 'A'); await sleep(100);
      r.saveLabel = [...dialog().querySelectorAll('button')].find((b) => b.textContent.startsWith('Save')).textContent;
      [...dialog().querySelectorAll('button')].find((b) => b.textContent.startsWith('Save')).click(); await sleep(300);
      r.changed = __editor.chordList()[0].text;
      // Ctrl+S from inside a text field still saves.
      const field = document.querySelector('.inspector input, .inspector select, input');
      key('s', { ctrlKey: true }, field || window); await sleep(400);
      type(dialog().querySelector('input'), 'Church check'); await sleep(100);
      dialog().querySelector('form').requestSubmit(); await idle();
      r.savedAs = S().savedAs;
      const reopened = await window.chartshift.library.read('Church check');
      r.reopenedBytes = reopened.data.byteLength;
      await window.__openFile('Church check.chartshift', new Uint8Array(reopened.data)); await idle();
      r.afterReopen = __editor.chordList()[0].text;
      // All the chords, made bold at once.
      __editor.selectChords(); await sleep(100);
      r.selected = S().selection.size;
      press('Bold'); await sleep(200);
      r.boldChords = S().pages.flatMap((p) => p.pieces.filter((x) => x.chord)).map((x) => x.kind === 'text' && x.bold);
      // Text pasted from a website lands in the page's style, chords and all.
      __editor.select([]);
      const data = new DataTransfer();
      data.setData('text/plain', '[Bridge]' + String.fromCharCode(10) + 'C         G/B      Am7' + String.fromCharCode(10) + 'Here I am to worship');
      document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
      await sleep(300);
      const pasted = S().pages[S().activePage].pieces.filter((p) => S().selection.has(p.id));
      r.pasted = pasted.map((p) => [p.text, !!p.chord, p.bold, p.size]);
      r.pasteStatus = S().status;
      // Undo takes the paste away again.
      key('z', { ctrlKey: true }); await sleep(200);
      r.afterUndo = S().pages[S().activePage].pieces.filter((p) => pasted.some((q) => q.id === p.id)).length;
      r.undoStatus = S().status;
      // The debug console.
      key('D', { ctrlKey: true, shiftKey: true }); await sleep(400);
      r.debugTitle = dialog() && dialog().querySelector('h2').textContent;
      r.debugLines = dialog() ? dialog().querySelectorAll('.debug-log li').length : 0;
      if (dialog()) press('Close Debug console', dialog());
      await sleep(200);
      return r;
    } catch (error) { return { pageError: String(error && error.stack || error) }; } })()`);
    if (report.church.pageError) throw new Error('church checks failed: ' + report.church.pageError);

    // Working right on the page, playing from the screen, and the library's
    // keys and setlists.
    report.newer = await page(`(async () => { try {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const S = () => __editor.getState();
      const idle = async () => { await sleep(100); for (let i = 0; i < 600 && document.querySelector('.busy'); i++) await sleep(50); await sleep(250); };
      const until = async (test) => { for (let i = 0; i < 100 && !test(); i++) await sleep(50); return test(); };
      const dialog = () => document.querySelector('dialog[open]');
      const nameOf = (x) => x.getAttribute('aria-label') || (x.querySelector('.menu-label') || x).textContent.trim();
      const press = (name, scope = document) => { const el = [...scope.querySelectorAll('button, [role=tab], [role=menuitem], [role=radio]')].find((x) => nameOf(x) === name); if (!el) throw new Error('no control named ' + name); el.click(); };
      const type = (el, value) => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); };
      const key = (k, mods = {}, target = document.body) => target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...mods }));
      const fire = (kind, x, y, mods = {}) => { const canvas = document.querySelector('.sheet canvas'), r = canvas.getBoundingClientRect(), z = S().zoom; const E = kind === 'dblclick' ? MouseEvent : PointerEvent; canvas.dispatchEvent(new E(kind, { bubbles: true, cancelable: true, clientX: r.left + x * z, clientY: r.top + y * z, button: 0, pointerId: 1, pointerType: 'mouse', ...mods })); };
      const unnamed = (scope) => [...scope.querySelectorAll('button, select, input')].filter((b) => !(nameOf(b) || (b.labels && b.labels.length))).length;
      const quick = async (value) => { type(document.querySelector('.quick input'), value); await sleep(60); document.querySelector('.quick').requestSubmit(); await sleep(150); };
      const r = {};
      press('More file actions'); await sleep(200); press('Open the sample chart'); await idle();
      document.querySelector('.workspace').scrollTop = 0;
      // Double-click a chord, get it wrong, then right.
      const first = __editor.chordList()[0];
      fire('dblclick', first.x + 2, first.y + 2); await sleep(150);
      r.quickLabel = document.querySelector('.quick').getAttribute('aria-label');
      r.quickUnnamed = unnamed(document.querySelector('.quick'));
      await quick('zzz');
      r.quickError = document.querySelector('.quick .error').textContent;
      await quick('G/B');
      r.quickChord = __editor.chordList()[0].text;
      // Change a word to a longer one: the rest of its line makes room.
      const word = S().pages[0].pieces.find((p) => p.t === 'light'), after = () => S().pages[0].pieces.find((p) => p.t === 'hills').x;
      const before = after();
      fire('dblclick', word.x + 1, word.y + 2); await sleep(150);
      await quick('brightness');
      const typed = S().pages[0].pieces.find((p) => p.text === 'brightness');
      r.word = { font: typed.font, bold: typed.bold, pushed: after() - before };
      // The right-click menu.
      const c = __editor.chordList()[1];
      fire('contextmenu', c.x + 2, c.y + 3, { button: 2 }); await sleep(200);
      const list = document.querySelector('.menu-list.context');
      r.menu = [...list.querySelectorAll('[role=menuitem]')].map(nameOf);
      const box = list.getBoundingClientRect();
      r.menuFits = box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight;
      key('Escape', {}, document.activeElement); await sleep(150);
      r.menuClosed = !document.querySelector('.menu-list.context');
      // Highlighter.
      key('h'); await sleep(150);
      fire('pointerdown', 80, 192); fire('pointermove', 160, 193); fire('pointermove', 240, 192); fire('pointerup', 240, 192); await sleep(100);
      r.ink = S().pages[0].pieces.filter((p) => p.kind === 'ink').length;
      r.inkBar = !!document.querySelector('[aria-label="Highlighter style"]');
      key('Escape'); await sleep(100);
      r.toolAfterEscape = S().tool;
      // The key, from the toolbar.
      const keyBox = document.querySelector('[aria-label="Key"]');
      r.keyWas = keyBox.selectedOptions[0].textContent;
      press('Up a half step'); await sleep(200);
      r.keyIs = document.querySelector('[aria-label="Key"]').selectedOptions[0].textContent;
      // Ctrl and the wheel zoom without losing the spot under the pointer.
      const area = document.querySelector('.workspace'), sheet = () => document.querySelector('.sheet').getBoundingClientRect();
      const at = { x: sheet().left + 200, y: sheet().top + 200 }, z0 = S().zoom, r0 = sheet();
      for (let i = 0; i < 3; i++) area.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: -40, clientX: at.x, clientY: at.y, bubbles: true, cancelable: true }));
      r.zoomed = S().zoom / z0;
      r.zoomDrift = Math.hypot((at.x - r0.left) / z0 - (at.x - sheet().left) / S().zoom, (at.y - r0.top) / z0 - (at.y - sheet().top) / S().zoom);
      key('0', { ctrlKey: true }); await sleep(100);
      // Leaving with changes asks first; Cancel stays, Save saves and goes on.
      __editor.set({ savedAs: '', name: 'Newer check' });
      window.__askInApp = true;
      press('ChartShift: back to the start screen'); await until(dialog);
      r.ask = dialog().querySelector('h2').textContent;
      press('Cancel', dialog()); await sleep(200);
      r.stayed = !!S().pages;
      press('ChartShift: back to the start screen'); await until(dialog);
      press('Save', dialog()); await until(() => dialog() && dialog().querySelector('form input'));
      type(dialog().querySelector('input'), 'Newer check'); await sleep(80);
      dialog().querySelector('form').requestSubmit();
      await until(() => document.querySelector('.home')); await idle();
      r.home = !!document.querySelector('.home') && !S().pages;
      await until(() => document.querySelector('.song-card img'));
      r.thumbs = document.querySelectorAll('.song-card img').length;
      r.homeUnnamed = unnamed(document);
      r.homeH1 = document.querySelectorAll('h1').length;
      // A setlist that wants the song two half steps up, and one that is gone.
      await window.chartshift.library.saveSetlist('Newer set', ['Newer check', 'Not there'], [{ shift: 2, note: 'Softly' }, null]);
      r.setlist = (await window.chartshift.library.list()).setlists.find((s) => s.name === 'Newer set');
      press('Library'); await sleep(500);
      r.songKey = await until(() => { const row = [...document.querySelectorAll('.list.songs li')].find((li) => li.textContent.includes('Newer check')); return row && row.querySelector('.key-tag') && row.querySelector('.key-tag').lastChild.textContent; });
      // Tags: typed on a song, shown beside it, and used to filter the list.
      press('More for Newer check', dialog()); await sleep(150); press('Tags…'); await sleep(150);
      type(dialog().querySelector('input[name=tags]'), 'Christmas, slow , christmas'); await sleep(80);
      dialog().querySelector('input[name=tags]').form.requestSubmit();
      await until(() => dialog().querySelector('.tag')); await sleep(150);
      const songNames = () => [...document.querySelectorAll('.list.songs .name')].map((x) => x.textContent);
      r.tags = { shown: [...dialog().querySelectorAll('.tag')].map((x) => x.textContent), before: songNames().length };
      press('Show only Christmas songs', dialog()); await sleep(200);
      r.tags.filtered = songNames();
      r.tags.unnamed = unnamed(dialog());
      press('Show only Christmas songs', dialog()); await sleep(150);
      type(dialog().querySelector('input[type=search]'), 'every shadow starts'); await sleep(200);
      r.foundByWords = [...document.querySelectorAll('.list.songs .name')].map((x) => x.textContent);
      press('Setlists'); await sleep(200);
      const pick = [...dialog().querySelectorAll('select')].find((x) => [...x.options].some((o) => o.value === 'Newer set'));
      type(pick, 'Newer set'); await sleep(200);
      r.setlistUnnamed = unnamed(dialog());
      r.shiftShown = dialog().querySelector('.setlist-songs select').selectedOptions[0].textContent;
      // Next week's setlist from this one; and one whose name is taken, in other capitals.
      const nameIt = async (button, name) => { press(button, dialog()); await sleep(150); const box = dialog().querySelector('input[name=name]'); type(box, name); await sleep(80); box.form.requestSubmit(); await sleep(500); };
      const sets = async () => (await window.chartshift.library.list()).setlists;
      await nameIt('Copy…', 'Next week');
      await nameIt('Rename…', 'Week after');
      r.copied = { now: dialog().querySelector('.setlist-songs select') && [...dialog().querySelectorAll('select')][0].value, sets: (await sets()).filter((s) => /Newer set|Next week|Week after/.test(s.name)).map((s) => [s.name, s.songs.length, s.extras && s.extras[0].shift]) };
      const fresh = dialog().querySelector('form input[type=text]');
      type(fresh, 'newer SET'); await sleep(80); fresh.form.requestSubmit(); await sleep(500);
      r.copied.refused = document.querySelector('.modal-status').textContent;
      r.copied.kept = (await sets()).find((s) => s.name === 'Newer set').songs.length;
      // A song is added by typing part of its name and pressing Enter.
      type([...dialog().querySelectorAll('select')][0], 'Week after'); await sleep(200);
      type(dialog().querySelector('.add-songs input'), 'newer ch'); await sleep(150);
      r.copied.offered = [...dialog().querySelectorAll('.add-songs li .name')].map((x) => x.textContent);
      key('Enter', {}, dialog().querySelector('.add-songs input')); await sleep(500);
      const longer = (await sets()).find((s) => s.name === 'Week after');
      r.copied.added = [longer.songs, longer.extras[0].shift];
      // The rest of the service: an item that is not a song, how long things take, and the order as text.
      press('Add item', dialog()); await sleep(150); press('Prayer'); await sleep(500);
      const itemName = dialog().querySelector('.setlist-songs .item-name input');
      type(itemName, 'Newer check'); itemName.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); await sleep(500);
      const minutes = dialog().querySelector('.setlist-songs .minutes input');
      type(minutes, '5'); minutes.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); await sleep(500);
      const service = (await sets()).find((s) => s.name === 'Week after');
      r.service = { item: [service.songs[3], service.extras[3]], minutes: service.extras[0].minutes, length: dialog().querySelector('.setlist-length').textContent, unnamed: unnamed(dialog()) };
      press('Copy as text', dialog()); await sleep(300);
      r.service.text = await window.chartshift.readClipboardText();
      press('Perform', dialog()); await until(() => document.querySelector('dialog.perform[open]')); await sleep(500);
      const service2 = document.querySelector('dialog.perform');
      key('End', {}, service2.querySelector('.perform-stage')); await sleep(400);
      r.service.card = [service2.querySelector('h2').textContent, service2.querySelectorAll('.perform-stage canvas').length, service2.querySelector('.perform-key').textContent];
      // Capo, tempo and plain chords are there again the next time, on this PC.
      key('Home', {}, service2.querySelector('.perform-stage')); await sleep(300);
      type(service2.querySelector('select[aria-label="Capo"]'), '1'); await sleep(300);
      type(service2.querySelector('input[type=number]'), '72'); await sleep(200);
      service2.dispatchEvent(new Event('cancel', { cancelable: true })); await sleep(400);
      const again = async () => { press('Library'); await sleep(500); press('Setlists'); await sleep(200); type([...dialog().querySelectorAll('select')][0], 'Week after'); await sleep(200); press('Perform', dialog()); await until(() => document.querySelector('dialog.perform[open]')); await sleep(500); return document.querySelector('dialog.perform'); };
      const third = await again();
      const capoNow = () => third.querySelector('select[aria-label="Capo"]').value;
      r.kept = { capo: capoNow(), tempo: third.querySelector('input[type=number]').value, key: third.querySelector('.perform-key').textContent };
      key('n', {}, third.querySelector('.perform-stage')); await sleep(300);
      r.kept.otherKey = [third.querySelector('.perform-key').textContent, capoNow()];
      key('Home', {}, third.querySelector('.perform-stage')); await sleep(300);
      type(third.querySelector('select[aria-label="Capo"]'), '0'); await sleep(300);
      third.dispatchEvent(new Event('cancel', { cancelable: true })); await sleep(400);
      press('Library'); await sleep(500); press('Setlists'); await sleep(200); type([...dialog().querySelectorAll('select')][0], 'Week after'); await sleep(200);
      press('Print the order', dialog()); await sleep(700);
      r.service.order = [document.querySelector('dialog[open] h2').textContent, document.querySelectorAll('dialog[open] canvas').length];
      dialog().dispatchEvent(new Event('cancel', { cancelable: true })); await sleep(300);
      press('Library'); await sleep(500); press('Setlists'); await sleep(200);
      type([...dialog().querySelectorAll('select')][0], 'Newer set'); await sleep(200);
      press('Perform', dialog()); await until(() => document.querySelector('dialog.perform[open]')); await sleep(600);
      const stage = document.querySelector('dialog.perform');
      r.perform = { key: stage.querySelector('.perform-key').textContent, note: stage.querySelector('.perform-note').textContent, unnamed: unnamed(stage), drawn: stage.querySelectorAll('.perform-stage canvas').length, title: stage.querySelector('h2').textContent, status: S().status };
      // A capo changes the shapes on the page, not the key; both come back exactly.
      const inShapes = () => stage.querySelector('.perform-key').textContent;
      const pic = () => stage.querySelector('.perform-stage canvas').toDataURL();
      const capoBox = () => stage.querySelector('select[aria-label="Capo"]');
      const plainPic = pic();
      type(capoBox(), '3'); await sleep(400);
      r.capo = { key: inShapes(), says: capoBox().selectedOptions[0].textContent, changed: pic() !== plainPic };
      press('Up a half step', stage); await sleep(300); press('Down a half step', stage); await sleep(300);
      r.capo.stays = capoBox().value;
      type(capoBox(), '0'); await sleep(400);
      r.capo.back = pic() === plainPic;
      // Finger shapes for the chords, and plain chords on the page and back.
      press('Chords', stage); await sleep(250);
      r.shapes = { drawn: stage.querySelectorAll('.chord-shapes canvas').length, first: stage.querySelector('.chord-shapes canvas').getAttribute('aria-label'), unnamed: unnamed(stage) };
      press('Chords', stage); await sleep(150);
      stage.querySelector('.perform-stage').focus();
      const where = () => stage.querySelector('.perform-title').textContent;
      const p1 = where(); key('PageDown', {}, document.activeElement); await sleep(300); r.perform.turned = where() !== p1;
      key('d', {}, document.activeElement); await sleep(150); r.perform.night = stage.classList.contains('night');
      key('d', {}, document.activeElement);
      key('Home', {}, document.activeElement); await sleep(200);
      press('Parts', stage); await sleep(150);
      r.parts = [...stage.querySelectorAll('.perform-list li button')].map((b) => b.childNodes[1].textContent);
      r.partsUnnamed = unnamed(stage);
      stage.querySelectorAll('.perform-list li button')[r.parts.length - 1].click(); await sleep(300);
      const atPart = where(), sheetBox = stage.querySelector('.perform-sheet').getBoundingClientRect(), flag = stage.querySelector('.part-mark').getBoundingClientRect();
      key('1', {}, document.activeElement); await sleep(300);
      r.jumped = { moved: where() !== atPart, onSheet: flag.top >= sheetBox.top && flag.bottom <= sheetBox.bottom + 1, listClosed: !stage.querySelector('.perform-list'), marked: !!stage.querySelector('.part-mark') };
      key('Escape', {}, document.activeElement); stage.dispatchEvent(new Event('cancel', { cancelable: true })); await sleep(400);
      r.performClosed = !document.querySelector('dialog.perform');
      // The shortcuts sheet, and the dark colours.
      key('F1'); await sleep(250);
      r.shortcuts = dialog() && dialog().querySelector('h2').textContent;
      dialog().dispatchEvent(new Event('cancel', { cancelable: true })); await sleep(250);
      // A text file dropped on the window.
      const dt = new DataTransfer(); dt.items.add(new File(['Verse 1' + String.fromCharCode(10) + 'G       C' + String.fromCharCode(10) + 'Hello there world'], 'Dropped.txt'));
      window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); await until(() => S().pages); await idle();
      r.dropped = { name: S().name, text: S().write && S().write.text };
      window.__askInApp = false;
      // Find and replace: on a chart, then in a typed song.
      const findBox = async (find, to) => { type(document.querySelector('.find-bar input[type=search]'), find); await sleep(80); type(document.querySelector('.find-bar input[type=text]'), to); await sleep(80); };
      __editor.set({ dirty: false });
      press('More file actions'); await sleep(200); press('Open the sample chart'); await sleep(400); await idle();
      const chordsBefore = __editor.chordList().map((c) => c.text);
      key('f', { ctrlKey: true }); await sleep(200);
      await findBox('lift it up', '');
      r.phrase = document.querySelector('.find-count').textContent;
      r.phraseSelected = S().selection.size;
      await findBox('song', 'music');
      r.findUnnamed = unnamed(document.querySelector('.find-bar'));
      press('Replace all'); await sleep(200);
      r.replaced = [document.querySelector('.find-news').textContent, S().pages.flatMap((p) => p.pieces).filter((p) => p.text === 'music').length];
      press('Close find'); await sleep(100);
      __editor.undo(); await sleep(100);
      r.replaceUndone = S().pages.flatMap((p) => p.pieces).filter((p) => p.text === 'music').length;
      // A saved PDF has its words in it: opened again, its chords are known without OCR.
      const pdf = await window.__makePdf();
      await window.__openFile('Again.pdf', pdf); await idle();
      r.pdfChords = [chordsBefore.join(' '), __editor.chordList().map((c) => c.text).join(' ')];
      r.pdfWords = [...new Set(S().pages[0].pieces.filter((p) => p.t).map((p) => p.t))].slice(0, 12);
      // Plain chords, on a typed song and on a chart; and the words alone, copied.
      __editor.startWriting({ meta: { title: 'Fancy', artist: '', key: 'C', tempo: '', time: '', capo: '' }, text: 'Verse 1' + String.fromCharCode(10) + '[Cmaj7]Hello [Am7]there [G/B]my [Bdim]friend', diagrams: null, columns: 1, drafts: [] }, {}); await idle();
      __editor.simplify(); await sleep(100);
      r.simple = { typed: S().write.text.split(String.fromCharCode(10))[1] };
      __editor.undo(); await sleep(100);
      r.simple.undone = S().write.text.split(String.fromCharCode(10))[1];
      press('More file actions'); await sleep(200); press('Copy the words only'); await sleep(300);
      r.simple.words = await window.chartshift.readClipboardText();
      __editor.set({ dirty: false });
      await window.__openFile('Again.pdf', pdf); await idle();
      const firstChord = __editor.chordList()[0].text;
      __editor.changeChords(new Map([[__editor.chordList()[0].key, firstChord + 'maj7']])); await sleep(100);
      __editor.simplify(); await sleep(100);
      r.simple.chart = __editor.chordList()[0].text === firstChord;
      press('Chords'); await sleep(200); press('Chord shapes…'); await until(dialog); await sleep(200);
      r.simple.dialog = [dialog().querySelectorAll('.chord-shapes canvas').length, __editor.chordNames().length, unnamed(dialog())];
      dialog().dispatchEvent(new Event('cancel', { cancelable: true })); await sleep(250);
      // A sheet of the words for the singers.
      press('More file actions'); await sleep(200); press('Print the words only…'); await until(dialog); await sleep(400);
      r.wordsSheet = [dialog().querySelector('h2').textContent, dialog().querySelectorAll('canvas, img').length];
      dialog().dispatchEvent(new Event('cancel', { cancelable: true })); await sleep(250);
      // Several files into the library at once.
      const bytes = (text) => async () => new TextEncoder().encode(text);
      const chords = '{title: Many One}' + String.fromCharCode(10) + '[G]Hello [C]there';
      r.many = await window.__addFiles([{ name: 'Many One.cho', read: bytes(chords) }, { name: 'Newer check.txt', read: bytes('x') }, { name: 'Bad.pdf', read: bytes('nope') }, { name: 'Again.pdf', read: async () => pdf }]);
      r.manyThere = [await window.chartshift.library.exists('Many One'), await window.chartshift.library.exists('Again')];
      return r;
    } catch (error) { return { pageError: String(error && error.stack || error) }; } })()`);
    if (report.newer.pageError) throw new Error('newer checks failed: ' + report.newer.pageError);

    // Opened from Explorer: a file from elsewhere, and one of the library's own.
    const stateNow = () => page(`(async () => { await new Promise((r) => setTimeout(r, 900)); for (let i = 0; i < 200 && document.querySelector('.busy'); i++) await new Promise((r) => setTimeout(r, 50)); const s = __editor.getState(); return [s.name, s.savedAs]; })()`);
    await page(`__editor.set({ dirty: false }); 0`);
    const outside = path.join(process.env.CHARTSHIFT_LIBRARY, '..', 'From Explorer.cho');
    await fs.writeFile(outside, '[G]Hello [C]there');
    openFromExplorer(outside);
    report.explorer = [await stateNow()];
    openFromExplorer(path.join(process.env.CHARTSHIFT_LIBRARY, 'Newer check.chartshift'));
    report.explorer.push(await stateNow());

    // The whole library out to a zip, back in again, and into another folder: tags and running orders go along.
    const spare = path.join(process.env.CHARTSHIFT_LIBRARY, '..');
    const { showSaveDialog, showOpenDialog } = systemDialog;
    const home = process.env.CHARTSHIFT_LIBRARY, listNow = () => page(`window.chartshift.library.list()`);
    const looks = (l) => ({ tags: l.songs.find((s) => s.name === 'Newer check')?.tags, item: l.setlists.find((s) => s.name === 'Week after')?.extras?.[3], songs: l.songs.length });
    systemDialog.showSaveDialog = async () => ({ canceled: false, filePath: path.join(spare, 'all.zip') });
    await page(`window.chartshift.library.exportAll()`);
    report.moved = { before: looks(await listNow()) };
    process.env.CHARTSHIFT_LIBRARY = path.join(spare, 'second');
    await fs.mkdir(process.env.CHARTSHIFT_LIBRARY, { recursive: true });
    systemDialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path.join(spare, 'all.zip')] });
    await page(`window.chartshift.library.importAll()`);
    report.moved.imported = looks(await listNow());
    const third = path.join(spare, 'third');
    systemDialog.showOpenDialog = async () => ({ canceled: false, filePaths: [third] });
    await page(`window.chartshift.library.setFolder(null)`);
    process.env.CHARTSHIFT_LIBRARY = third;
    report.moved.folder = looks(await listNow());
    process.env.CHARTSHIFT_LIBRARY = home;
    Object.assign(systemDialog, { showSaveDialog, showOpenDialog });

    // Navigation away from the app is refused.
    await page(`location.href = 'https://example.com/'; 0`).catch(() => {});
    await sleep(400);
    report.urlAfterNavigation = win.webContents.getURL();

    // A second window showing the same page gets no privileged access.
    const other = new BrowserWindow({ show: false, webPreferences: { preload, contextIsolation: true, nodeIntegration: false, sandbox: true } });
    await other.loadURL('app://chartshift/index.html');
    report.otherWindow = await other.webContents.executeJavaScript(`window.chartshift.library.list().then(() => 'allowed', () => 'refused')`);
    other.destroy();

    // Mixed page sizes really come out as differently sized sheets.
    const sheets = [[8.5, 11], [11, 8.5], [5.833, 8.264], [8.5, 11]].map(([widthIn, heightIn]) => ({ png: DOT_PNG, widthIn, heightIn }));
    const pdf = await withPrintWindow(sheets, (printWin) => printWin.webContents.printToPDF({ preferCSSPageSize: true, printBackground: true }));
    report.mixedPrint = [...pdf.toString('latin1').matchAll(/\/MediaBox\s*\[\s*([\d.\s-]+)\]/g)].map((m) => m[1].trim().split(/\s+/).slice(2).map((n) => Math.round(Number(n))).join('x'));

    // Checking at start-up: with the setting on and an older version pretended,
    // the app says an update is available soon after it opens; and with the
    // setting off it stays quiet.
    const restart = async () => {
      const opened = new Promise((resolve) => win.webContents.once('did-finish-load', resolve));
      await win.loadURL('app://chartshift/index.html?debug');
      await opened;
    };
    const noteAppears = async (ms) => {
      for (const until = Date.now() + ms; Date.now() < until;) {
        await sleep(300);
        const text = await page(`document.querySelector('.update-note')?.textContent || ''`);
        if (text) return text;
      }
      return '';
    };
    pretendVersion('0.0.1');
    await restart();
    report.startup = { quietWhenOff: (await noteAppears(5000)) === '' };
    await page(`window.chartshift.settings.set({ checkUpdatesAtStartup: true })`);
    await restart();
    report.startup.note = await noteAppears(15000);
    report.startup.status = await page(`document.querySelector('[role=status]').textContent`);
    if (report.startup.note) {
      await page(`document.querySelector('.update-note').click()`);
      for (let i = 0; i < 40 && !(await page(`!!document.querySelector('dialog[open] .update-result')`)); i++) await sleep(250);
      report.startup.dialog = await page(`document.querySelector('dialog[open] .update-result')?.textContent || ''`);
      report.startup.checkbox = await page(`document.querySelector('dialog[open] input[type=checkbox]').checked`);
      report.startup.offersDownload = await page(`[...document.querySelectorAll('dialog[open] button')].some((b) => /^Download version/.test(b.textContent))`);
    }
    pretendVersion(null);
    await page(`window.chartshift.settings.set({ checkUpdatesAtStartup: false })`);

    // OCR must still work under the content security policy.
    if (process.env.CHARTSHIFT_SMOKE_OCR) {
      await win.loadURL('app://chartshift/index.html?sample&ocr');
      const deadline = Date.now() + 90000;
      while (Date.now() < deadline) {
        await sleep(500);
        const status = await page(`document.querySelector('[role=status]').textContent`);
        if (/^Found \d+ chords/.test(status) || /could not open|wrong|failed/i.test(status)) { report.ocr = status; break; }
      }
    }
    console.log('SMOKE REPORT:' + JSON.stringify(report));
  });
}

// Helpers injected into the page for the screenshot scenes.
const PAGE_HELPERS = `
  window.__h = {
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    idle: async () => { for (let i = 0; i < 400 && document.querySelector('.busy'); i++) await __h.sleep(50); await __h.sleep(120); },
    // Finds a button, tab or radio by its visible text or accessible name.
    find: (name, scope = document) => [...scope.querySelectorAll('button, [role=tab], [role=menuitem], summary')].find((el) =>
      (el.getAttribute('aria-label') || '') === name || el.textContent.trim() === name
      || (el.getAttribute('aria-label') || '').startsWith(name) || el.textContent.trim().startsWith(name)),
    press: async (name, scope) => { const el = __h.find(name, scope); if (!el) throw new Error('no control named ' + name); el.click(); await __h.sleep(250); },
    type: (el, value) => {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
      el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
    },
    // Pointer events at a position given in page points on page N.
    pointer: (pageIndex, type, x, y) => {
      const canvas = document.querySelectorAll('.sheet canvas')[pageIndex];
      const r = canvas.getBoundingClientRect(), z = __editor.getState().zoom;
      canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: r.left + x * z, clientY: r.top + y * z, button: 0, pointerId: 1 }));
    },
    click: (pageIndex, x, y) => { __h.pointer(pageIndex, 'pointerdown', x, y); __h.pointer(pageIndex, 'pointerup', x, y); },
    closeDialog: async () => { const d = document.querySelector('dialog[open]'); if (d) { d.dispatchEvent(new Event('cancel', { cancelable: true })); await __h.sleep(250); } },
  };
`;

// Each scene sets something up; a screenshot is taken after it.
const SCENES = [
  ['01-sample', `await __h.press('Fit'); document.querySelector('.workspace').scrollTop = 0;`],
  ['02-selection', `
    __editor.set({ level: 'line', tool: 'select' });
    const p = __editor.getState().pages[0].pieces.find((q) => q.y > 170 && q.y < 182);
    __h.click(0, p.x + p.w / 2, p.y + p.h / 2);`],
  ['03-text-editing', `
    __editor.select([]);
    await __h.press('Text box');
    __h.pointer(0, 'pointerdown', 330, 120);
    await __h.sleep(200);
    __h.type(document.querySelector('textarea.text-editor'), 'Capo 2 - repeat chorus twice');`],
  ['04-chords', `
    document.activeElement && document.activeElement.blur();
    await __h.sleep(150);
    await __h.press('Move');
    __editor.select([]);
    __editor.autoSections();
    const tab = __h.find('Chords'); if (tab) tab.click();`],
  ['04b-sections', `await __h.press('Sections');`],
  ['04c-page-and-menu', `await __h.press('Page'); await __h.press('More file actions');`],
  ['05-library', `
    await __h.press('More file actions');
    await __h.press('Sections');
    await __h.press('Library');
    await __h.sleep(400);`],
  ['05b-setlists', `await __h.press('Setlists');`],
  ['06-library-folder', `await __h.press('Folder and sync');`],
  ['07-print-preview', `
    await __h.closeDialog();
    const pages = __editor.getState().pages;
    __editor.commit([pages[0], { ...pages[1], w: 792, h: 612 }], { status: 'Page 2 turned to landscape (screenshot set-up).' });
    await __h.press('Print');
    await __h.sleep(400);`],
  ['07b-print-preview-own-size', `
    document.querySelector('dialog[open] input[type=radio]').click();
    await __h.press('Larger preview');
    await __h.sleep(300);`],
  ['08-save-name', `
    await __h.closeDialog();
    __editor.undo();
    await __h.press('Save');
    await __h.sleep(200);`],
  ['09-conflict', `
    __h.type(document.querySelector('dialog input'), 'Morning Light');
    document.querySelector('dialog form').requestSubmit();
    await __h.sleep(400); await __h.idle();
    await window.chartshift.library.write('Morning Light', new Uint8Array([80, 75, 5, 6, 9]), { expect: __editor.getState().baseVersion });
    __editor.selectAll(); __editor.moveSelection(0, 2); __editor.select([]);
    await __h.press('Save');
    await __h.idle();`],
  ['10-two-pages', `
    await __h.closeDialog();
    __editor.select([]);
    await __h.press('Two pages side by side');
    document.querySelector('.workspace').scrollTop = 0;`],
  ['11-drag-to-other-page', `
    __editor.set({ level: 'section', tool: 'select' });
    const z = __editor.getState().zoom;
    const g = __editor.getState().pages[0].pieces.find((q) => q.y > 280 && q.y < 300);
    const sheets = [...document.querySelectorAll('.sheet canvas')];
    const a = sheets[0].getBoundingClientRect(), b = sheets[1].getBoundingClientRect();
    const fire = (type, x, y) => sheets[0].dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, pointerId: 1 }));
    const sx = a.left + (g.x + g.w / 2) * z, sy = a.top + (g.y + g.h / 2) * z;
    fire('pointerdown', sx, sy); fire('pointermove', sx + 8, sy + 8); fire('pointermove', b.left + 150 * z, b.top + 420 * z);
    window.__drop = () => fire('pointerup', b.left + 150 * z, b.top + 420 * z);
    await __h.sleep(200);`],
  ['12-after-drop', `window.__drop(); await __h.sleep(200);`],
  ['13-new-song-dialog', `
    await __h.closeDialog();
    window.confirm = () => true;
    await __h.press('New');`],
  ['14-write-tab', `
    __h.type(document.querySelector('dialog[open] input[type=text]'), 'Morning Song');
    document.querySelector('dialog[open] form').requestSubmit();
    await __h.sleep(400);
    __h.type(document.querySelector('.write-box textarea'), 'Verse 1\\n[G]Morning light is [C]on the hills again\\n[Em]Every shadow [C]starts to fade a[D]way\\n\\nChorus\\n[C]Lift it [G]up, lift it [D]up, let it [Em]ring\\n[C]All to[G]gether [D]now we [G]sing\\n\\nVerse 2\\n[G]Evening comes and [C]still the song re[G]mains');
    __h.type([...document.querySelectorAll('.inspector select')].find((x) => [...x.options].some((o) => o.textContent === 'Ukulele')), 'guitar');
    await __h.press('Fit');
    await __h.sleep(300);`],
  ['14b-two-columns', `
    const base = __editor.getState().write.text;
    __editor.setWrite({ text: [base, base.replace(/Verse 1/, 'Verse 3').replace(/Verse 2/, 'Verse 4'), base.replace(/Verse 1/, 'Verse 5').replace(/Verse 2/, 'Bridge'), 'Outro\\n[G]One more long line that will not fit in a single column and so has to [C]wrap around to the next [D]line'].join('\\n\\n'), columns: 2 });
    __editor.set({ zoom: 0.9 });
    document.querySelector('.workspace').scrollTop = 0;
    await __h.sleep(300);`],
  ['15-write-structure', `__editor.setWrite({ text: __editor.getState().write.text.split('\\n\\nVerse 3')[0], columns: 1 }); await __h.press('Fit'); await __h.press('Sections');`],
  ['16-write-chords', `await __h.press('Chords');`],
  ['17-back-to-sample', `
    document.querySelector('.inspector [role=tab]').click();
    await __h.sleep(100);`],
  // Sheet music: the test hymn is handed in as window.__sheetPng (base64) by runShots.
  ['18-sheet-music', `
    window.confirm = () => true;
    await window.__openFile('Old Hundredth.png', Uint8Array.from(atob(window.__sheetPng), (c) => c.charCodeAt(0)));
    await __h.idle();
    await __h.press('More file actions');
    [...document.querySelectorAll('[role=menuitem]')].find((x) => x.textContent.includes('Read sheet music')).click();
    await __h.idle();`],
  ['19-sheet-labels', `
    await __h.press('Add to the page', document.querySelector('dialog[open]'));
    __editor.set({ selection: new Set() });
    await __h.press('Fit');`],
  ['20-tab-sheet', `
    await __h.press('More file actions');
    [...document.querySelectorAll('[role=menuitem]')].find((x) => x.textContent.includes('Read sheet music')).click();
    await __h.idle();
    await __h.press('Make a chord and tab sheet', document.querySelector('dialog[open]'));
    await __h.idle();
    await __h.press('Fit');`],
  ['21-chord-chart', `
    await window.__openFile('Old Hundredth.png', Uint8Array.from(atob(window.__sheetPng), (c) => c.charCodeAt(0)));
    await __h.idle();
    await __h.press('More file actions');
    [...document.querySelectorAll('[role=menuitem]')].find((x) => x.textContent.includes('Read sheet music')).click();
    await __h.idle();
    await __h.press('Make a chord chart', document.querySelector('dialog[open]'));
    for (let i = 0; i < 600 && document.querySelector('.busy'); i++) await __h.sleep(100);
    await __h.idle();
    await __h.press('Fit');`],
  ['22-quick-chord', `
    __editor.set({ dirty: false });
    await __h.press('More file actions');
    [...document.querySelectorAll('[role=menuitem]')].find((x) => x.textContent.includes('Open the sample')).click();
    await __h.sleep(500); await __h.idle(); await __h.sleep(500);
    document.querySelector('.workspace').scrollTop = 0;
    const c = __editor.chordList()[1];
    __editor.beginQuick(0, c.pieces[0]);`],
  ['23-page-menu', `
    __editor.endQuick();
    const c = __editor.chordList()[1], canvas = document.querySelector('.sheet canvas'), r = canvas.getBoundingClientRect(), z = __editor.getState().zoom;
    canvas.dispatchEvent(new PointerEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + (c.x + 2) * z, clientY: r.top + (c.y + 3) * z, button: 2, pointerType: 'mouse' }));`],
  ['24-highlighter', `
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    __editor.select([]);
    __editor.set({ tool: 'highlight' });
    __editor.addInk(0, [[70, 176], [330, 176]], 'highlight');
    __editor.addInk(0, [[350, 150], [372, 140], [390, 160], [410, 140], [430, 158]], 'pen');`],
  ['25-perform', `__editor.set({ tool: 'select' }); await __h.press('Perform'); await __h.sleep(500);`],
  ['26-perform-night', `document.querySelector('dialog.perform button[aria-label="Dark pages"], dialog.perform').click; [...document.querySelectorAll('dialog.perform button')].find((b) => /Two pages/.test(b.getAttribute('aria-label') || b.textContent)).click(); [...document.querySelectorAll('dialog.perform button')].find((b) => /Dark pages/.test(b.getAttribute('aria-label') || b.textContent)).click(); await __h.sleep(400);`],
  ['27-shortcuts', `
    [...document.querySelectorAll('dialog.perform button')].find((b) => /Dark pages/.test(b.getAttribute('aria-label') || b.textContent)).click();
    await __h.press('Done'); document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'F1', bubbles: true }));`],
  ['28-dark-editor', `await __h.closeDialog(); document.documentElement.dataset.theme = 'dark'; await __h.press('Chords');`],
  ['29-dark-library', `await __h.press('Library'); await __h.press('Setlists');`],
  ['30-dark-home', `await __h.closeDialog(); __editor.closeDoc(); await __h.sleep(1200);`],
  ['31-light-home', `document.documentElement.dataset.theme = 'light';`],
  ['32-find', `
    await __h.press('More file actions');
    [...document.querySelectorAll('[role=menuitem]')].find((x) => x.textContent.includes('Open the sample')).click();
    await __h.sleep(500); await __h.idle(); await __h.sleep(500);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true })); await __h.sleep(200);
    __h.type(document.querySelector('.find-bar input[type=search]'), 'lift it up');`],
  ['33-perform-parts', `
    await __h.press('Perform'); await __h.sleep(500);
    [...document.querySelectorAll('dialog.perform button')].find((b) => b.textContent.trim() === 'Parts').click(); await __h.sleep(200);`],
  ['34-perform-jump', `document.querySelectorAll('dialog.perform .perform-list li button')[2].click(); await __h.sleep(250);`],
  ['35-words-only', `
    document.querySelector('dialog.perform').dispatchEvent(new Event('cancel', { cancelable: true })); await __h.sleep(400);
    await __h.press('More file actions');
    [...document.querySelectorAll('[role=menuitem]')].find((x) => x.textContent.includes('Print the words only')).click(); await __h.sleep(700);`],
  ['36-tags', `await __h.closeDialog(); await __h.press('Library'); await __h.sleep(500);`],
  ['37-tags-edit', `[...document.querySelectorAll('dialog[open] button')].find((b) => b.getAttribute('aria-label') === 'More for Amazing Grace').click(); await __h.sleep(150);
    [...document.querySelectorAll('[role=menuitem]')].find((x) => x.textContent.includes('Tags')).click(); await __h.sleep(200);`],
  ['38-setlist-copy', `[...document.querySelectorAll('dialog[open] [role=tab]')].find((x) => x.textContent === 'Setlists').click(); await __h.sleep(200);
    [...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent === 'Copy…').click(); await __h.sleep(150);`],
  ['38b-setlist-add', `[...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent === 'Cancel').click(); await __h.sleep(150);`],
  ['39-perform-capo', `await __h.closeDialog(); await __h.press('Perform'); await __h.sleep(500); __h.type(document.querySelector('dialog.perform select[aria-label="Capo"]'), '2'); await __h.sleep(300);`],
  ['40-perform-chords', `[...document.querySelectorAll('dialog.perform button')].find((b) => b.textContent.trim() === 'Chords').click(); await __h.sleep(300);`],
  ['41-service', `
    document.querySelector('dialog.perform').dispatchEvent(new Event('cancel', { cancelable: true })); await __h.sleep(400);
    await window.chartshift.library.saveSetlist('Sunday 19 October', ['Welcome', 'Amazing Grace', 'Prayer', 'Holy Holy Holy', 'Sermon', 'Come Thou Fount'], [{ item: true, minutes: 3 }, { shift: 2, note: 'Start softly', minutes: 5 }, { item: true, note: 'Led by the elders', minutes: 4 }, { minutes: 4 }, { item: true, minutes: 30 }, null]);
    await __h.press('Library'); await __h.press('Setlists'); __h.type([...document.querySelectorAll('dialog[open] select')][0], 'Sunday 19 October'); await __h.sleep(300);`],
  ['42-service-dark', `document.documentElement.dataset.theme = 'dark'; await __h.sleep(200);`],
  ['43-service-card', `await __h.press('Perform', document.querySelector('dialog[open]')); await __h.sleep(700); const s = document.querySelector('dialog.perform .perform-stage'); s.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true })); await __h.sleep(100); s.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true })); await __h.sleep(500);`],
  ['44-shapes-dark', `document.querySelector('dialog.perform').dispatchEvent(new Event('cancel', { cancelable: true })); await __h.sleep(400); await __h.press('Chords'); await __h.press('Chord shapes…'); await __h.sleep(300);`],
  ['45-tags-dark', `await __h.closeDialog(); await __h.press('Library'); await __h.sleep(400);`],
  ['45b-order', `await __h.press('Setlists'); __h.type([...document.querySelectorAll('dialog[open] select')][0], 'Sunday 19 October'); await __h.sleep(200); await __h.press('Print the order', document.querySelector('dialog[open]')); await __h.sleep(600);`],
  ['46-light-again', `await __h.closeDialog(); document.documentElement.dataset.theme = 'light';`],
];

function runShots(win, { folder }) {
  // CHARTSHIFT_SHOT_SIZES="1280x800@100,900x600@100" takes only those, for a quick look.
  const only = (process.env.CHARTSHIFT_SHOT_SIZES || '').split(',').filter(Boolean);
  const sizes = [[1280, 800, 1], [1440, 900, 1], [900, 600, 1], [1280, 800, 1.25], [1280, 800, 1.5]]
    .filter(([w, h, z]) => !only.length || only.includes(`${w}x${h}@${z * 100}`));
  whenSampleOpens(win, async () => {
    const page = (code) => win.webContents.executeJavaScript(`(async () => { ${code} })()`);
    const failures = [];
    // Screenshots run from the source tree, where the test pictures are.
    const sheetPng = (await fs.readFile(path.join(__dirname, '..', 'test', 'fixtures', 'old-hundredth.png'))).toString('base64');
    // A library with some believable songs, so lists are not empty.
    await page(PAGE_HELPERS);
    await page(`
      window.confirm = () => true;
      localStorage.setItem('chartshift.prefs', JSON.stringify({ theme: 'light', favourites: ['Come Thou Fount'] }));
      const lib = window.chartshift.library;
      const songs = [['Amazing Grace', 'G', 'John Newton'], ['Be Thou My Vision', 'D', 'Irish hymn'], ['Come Thou Fount', 'D', 'Robert Robinson'], ['Holy Holy Holy', 'E', 'Reginald Heber'], ['It Is Well With My Soul (key of C, capo 2, long title to check wrapping)', 'C', 'Horatio Spafford']];
      const near = { G: ['C', 'D', 'Em'], D: ['G', 'A', 'Bm'], E: ['A', 'B', 'C#m'], C: ['F', 'G', 'Am'] };
      for (const [name, key, artist] of songs) {
        const [four, five, six] = near[key];
        const verse = (n) => 'Verse ' + n + '\\n[' + key + ']Morning light is [' + four + ']on the hills a[' + key + ']gain\\n[' + six + ']Every shadow [' + four + ']starts to fade a[' + five + ']way\\n\\n';
        __editor.startWriting({ meta: { title: name, artist, key, tempo: '80', time: '4/4', capo: '' }, text: verse(1) + verse(2) + verse(3), diagrams: null, columns: 1, drafts: [] }, {});
        await __h.idle();
        __editor.set({ savedAs: '', dirty: true, name });
        await __h.press('Save'); await __h.sleep(200);
        __h.type(document.querySelector('dialog[open] input'), name);
        document.querySelector('dialog[open] form').requestSubmit();
        await __h.idle();
      }
      await lib.saveSetlist('Sunday 12 October', ['Amazing Grace', 'Holy Holy Holy', 'Come Thou Fount'], [{ shift: 2, note: 'Start softly' }, null, { shift: 0, note: 'Repeat verse 3' }]);
      await lib.saveSetlist('Wednesday rehearsal', ['Be Thou My Vision']);
      await lib.setTags('Amazing Grace', ['Communion', 'slow']); await lib.setTags('Holy Holy Holy', ['Opening']); await lib.setTags('Come Thou Fount', ['Opening', 'Thanksgiving']);`);
    for (const [width, height, zoom] of sizes) {
      const dir = path.join(folder, `${width}x${height}${zoom === 1 ? '' : `@${Math.round(zoom * 100)}`}`);
      await fs.mkdir(dir, { recursive: true });
      win.setContentSize(width, height);
      win.webContents.setZoomFactor(zoom);
      const shoot = async (name) => { await sleep(350); await fs.writeFile(path.join(dir, `${name}.png`), await capture(win)); };
      await win.loadURL('app://chartshift/index.html?debug');
      await sleep(900);
      await shoot('00-welcome');
      const opened = new Promise((resolve) => win.once('page-title-updated', resolve));
      await win.loadURL('app://chartshift/index.html?sample&debug');
      await opened;
      await sleep(700);
      await page(PAGE_HELPERS);
      await page(`window.__sheetPng = ${JSON.stringify(sheetPng)};`);
      for (const [name, code] of SCENES) {
        try {
          await page(`await __h.idle(); ${code} await __h.idle();`);
          await shoot(name);
        } catch (error) {
          failures.push(`${path.basename(dir)}/${name}: ${String(error.message).split('\n')[0]}`);
        }
      }
      await page(`await __h.closeDialog(); await window.chartshift.library.remove('Morning Light').catch(() => {});`).catch(() => {});
    }
    console.log('SHOTS REPORT:' + JSON.stringify({ folder, failures }));
  });
}

module.exports = { runSmoke, runShots };
