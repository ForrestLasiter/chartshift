// What the right-click menu on a page offers, for the spot that was clicked.
export function pageMenuItems(editor, { pageIndex, hit, x, y, onCopy, onPaste }) {
  const st = editor.getState();
  const some = st.selection.size > 0;
  const chord = hit && editor.chordAt(pageIndex, hit);
  const word = hit && editor.wordAt(pageIndex, hit);
  const items = [];
  if (chord) items.push({ label: `Change chord ${chord.text}…`, icon: 'music', shortcut: 'Double-click', onSelect: () => editor.beginQuick(pageIndex, hit) });
  else if (word) items.push({ label: `Change “${word.text.slice(0, 18)}${word.text.length > 18 ? '…' : ''}”…`, icon: 'edit', shortcut: 'Double-click', onSelect: () => editor.beginQuick(pageIndex, hit) });
  else if (hit?.kind === 'text') items.push({ label: 'Edit text', icon: 'edit', shortcut: 'Double-click', onSelect: () => editor.beginEditText(pageIndex, hit) });
  if (!st.write) items.push({ label: 'Add a chord here…', icon: 'plus', onSelect: () => editor.beginNewChord(pageIndex, x, y) });
  items.push({ label: 'Add a text box here', icon: 'text', onSelect: () => editor.beginNewText(pageIndex, x, y) });
  items.push({ separator: true });
  items.push({ label: 'Cut', icon: 'cut', shortcut: 'Ctrl+X', disabled: !some, onSelect: () => { onCopy(); editor.deleteSelection(); } });
  items.push({ label: 'Copy', icon: 'copy', shortcut: 'Ctrl+C', disabled: !some, onSelect: onCopy });
  items.push({ label: 'Paste', icon: 'paste', shortcut: 'Ctrl+V', onSelect: onPaste });
  items.push({ label: 'Duplicate', icon: 'duplicate', shortcut: 'Ctrl+D', disabled: !some, onSelect: editor.duplicateSelection });
  items.push({ label: 'Delete', icon: 'trash', shortcut: 'Del', disabled: !some, danger: true, onSelect: editor.deleteSelection });
  items.push({ separator: true });
  if (hit) {
    for (const [level, label] of [['line', 'Select the whole line'], ['block', 'Select the chords and words together'], ['section', 'Select the section']]) {
      if (level === 'section' && hit.section == null) continue;
      if (hit.kind !== 'clip' && level !== 'section') continue;
      items.push({ label, onSelect: () => editor.selectAt(pageIndex, hit, level) });
    }
  }
  items.push({ label: 'Select everything on this page', shortcut: 'Ctrl+A', onSelect: editor.selectAll });
  items.push({ label: 'Select every chord in the song', onSelect: editor.selectChords });
  if (some && !st.write) {
    items.push({ separator: true });
    items.push({ label: 'Make a section from the selection', icon: 'sections', onSelect: () => editor.makeSection(`Section ${editor.sectionList(pageIndex).length + 1}`) });
    if (chord) items.push({ label: `“${chord.text}” is not a chord`, onSelect: () => editor.markChord('') });
  }
  return items;
}
