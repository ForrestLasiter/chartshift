// Where to put your fingers: a small diagram for each chord in a song.
import { useEffect, useRef, useState } from 'react';
import { DIAGRAM_SIZE, INSTRUMENTS, drawDiagram, shapeFor } from './lib/diagrams.js';
import { getPref, setPref } from './lib/prefs.js';
import { Modal } from './dialogs.jsx';

const SCALE = 2;

function Shape({ chord, instrument }) {
  const ref = useRef(null);
  const shape = shapeFor(chord, instrument);
  const w = DIAGRAM_SIZE.w * SCALE, h = DIAGRAM_SIZE.h * SCALE;
  useEffect(() => {
    const canvas = ref.current, dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);
    drawDiagram(ctx, { x: 0, y: 0, w, h, chord, instrument });
  }, [chord, instrument, w, h]);
  const frets = shape && shape.frets.map((f) => (f < 0 ? 'not played' : f === 0 ? 'open' : f)).join(', ');
  return (
    <li>
      <canvas ref={ref} role="img" style={{ width: w, height: h }}
        aria-label={shape ? `${chord}: frets from the lowest string, ${frets}` : `${chord}: no shape for this chord`} />
      {shape?.simplified && <small>plainer version</small>}
    </li>
  );
}

/** names: the chords to show, each once. */
export function ChordShapes({ names }) {
  const [instrument, setInstrument] = useState(() => (INSTRUMENTS[getPref('shapeInstrument', 'guitar')] ? getPref('shapeInstrument', 'guitar') : 'guitar'));
  return (
    <div className="chord-shapes">
      <label className="inline">Instrument
        <select value={instrument} onChange={(e) => { setInstrument(e.target.value); setPref('shapeInstrument', e.target.value); }}>
          {Object.entries(INSTRUMENTS).map(([id, { label }]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      <ul>{names.map((name) => <Shape key={name} chord={name} instrument={instrument} />)}</ul>
    </div>
  );
}

export function ChordShapesDialog({ names, onClose }) {
  return (
    <Modal title="Chord shapes" onClose={onClose} wide>
      <div className="modal-body">
        {names.length ? <ChordShapes names={names} /> : <p>None of the chords in this song have a name ChartShift knows. Use “Check the chords” to correct them.</p>}
        <p className="muted">“Plainer version” means the closest simple chord is shown, such as C7 for C9, or G for G/B.</p>
      </div>
    </Modal>
  );
}
