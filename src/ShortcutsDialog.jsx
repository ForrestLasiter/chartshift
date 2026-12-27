import { Modal } from './dialogs.jsx';

const GROUPS = [
  ['On the page', [
    ['Double-click, or Enter', 'Change a chord, word or text box'],
    ['Right-click, or the Menu key', 'More to do with what is there'],
    ['Drag', 'Move it (onto another page too)'],
    ['Shift + drag', 'Keep to a straight line'],
    ['Alt + drag', 'No snapping to other lines'],
    ['Arrow keys', 'Nudge (Shift: ten times as far)'],
    [', and .', 'Select the one before or after'],
    ['1 to 5', 'Select by section, block, line, word or letter'],
    ['Ctrl+A', 'Select everything on the page'],
    ['Ctrl+C, Ctrl+X, Ctrl+V', 'Copy, cut, paste'],
    ['Ctrl+D', 'Duplicate'],
    ['Delete', 'Delete'],
    ['Ctrl+Z, Ctrl+Y', 'Undo, redo'],
    ['Ctrl+F', 'Find and replace words'],
  ]],
  ['Tools', [['V', 'Move'], ['T', 'Text box'], ['H', 'Highlighter'], ['P', 'Pen'], ['E', 'Eraser']]],
  ['Key of the song', [['[ and ]', 'Down or up a half step']]],
  ['Looking around', [
    ['Ctrl + wheel', 'Zoom at the pointer'],
    ['Ctrl+Plus, Ctrl+Minus', 'Zoom in or out'],
    ['Ctrl+0', 'Fit the page to the window'],
    ['Space + drag, or the middle button', 'Move around the page'],
  ]],
  ['Songs', [
    ['Ctrl+N', 'New song'], ['Ctrl+O', 'Open a file'], ['Ctrl+L', 'Song library'], ['Ctrl+H', 'Find a hymn'],
    ['Ctrl+S', 'Save'], ['Ctrl+Shift+S', 'Save under a new name'], ['Ctrl+E', 'Save as PDF'], ['Ctrl+P', 'Print'], ['F5', 'Perform'],
  ]],
  ['Perform mode', [
    ['Right, Down, Space, Page Down', 'Next page (page-turner pedals send these)'],
    ['Left, Up, Page Up', 'Page before'],
    ['N and P', 'Next or previous song'], ['1 to 9', 'Go to that part of the song'], ['S', 'Auto-scroll'], ['M', 'Metronome'], ['D', 'Dark pages'], ['+ and −', 'Change key'], ['Esc', 'Leave'],
  ]],
];

export function ShortcutsDialog({ onClose }) {
  return (
    <Modal title="Keyboard and mouse" onClose={onClose} wide footer={<button type="button" className="btn primary" onClick={onClose}>Close</button>}>
      <div className="modal-body shortcuts" tabIndex={0} role="group" aria-label="Shortcuts">
        {GROUPS.map(([title, rows]) => (
          <section key={title}>
            <h3>{title}</h3>
            <dl>{rows.map(([keys, what]) => <div key={keys}><dt><kbd>{keys}</kbd></dt><dd>{what}</dd></div>)}</dl>
          </section>
        ))}
      </div>
    </Modal>
  );
}
