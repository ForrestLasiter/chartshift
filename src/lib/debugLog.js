// The debug console's record: everything the app reports (its status line),
// what it writes to the browser console, and every error, including ones
// nothing caught. Kept in memory, newest last, so a problem seen at church can
// be copied or saved and sent along with the song.
const MAX = 3000;
const entries = [];
const listeners = new Set();
// A fresh copy after each change, so React sees a change (and only then).
let snapshot = [];
let installed = false;

const text = (value) => {
  if (value instanceof Error) return `${value.name}: ${value.message}${value.stack ? `\n${value.stack.split('\n').slice(1, 6).join('\n')}` : ''}`;
  if (typeof value === 'string') return value;
  try { return JSON.stringify(value); } catch { return String(value); }
};

/** Adds a line. level: 'info' | 'warn' | 'error' | 'status' | 'action'. */
export function log(level, ...parts) {
  entries.push({ time: new Date(), level, text: parts.map(text).join(' ').slice(0, 4000) });
  if (entries.length > MAX) entries.splice(0, entries.length - MAX);
  snapshot = entries.slice();
  listeners.forEach((fn) => fn());
}

export const getEntries = () => snapshot;
export const clearLog = () => { entries.length = 0; snapshot = []; listeners.forEach((fn) => fn()); };
export const onLog = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

/** Starts recording the browser console and uncaught errors (once). */
export function installDebugLog() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  for (const [method, level] of [['log', 'info'], ['info', 'info'], ['warn', 'warn'], ['error', 'error'], ['debug', 'info']]) {
    const original = console[method].bind(console);
    console[method] = (...args) => { log(level, ...args); original(...args); };
  }
  window.addEventListener('error', (e) => log('error', e.error || e.message, e.filename ? `(${e.filename}:${e.lineno})` : ''));
  window.addEventListener('unhandledrejection', (e) => log('error', 'Unhandled:', e.reason));
  log('info', 'ChartShift started.');
}

const stamp = (d) => d.toTimeString().slice(0, 8);

/** The whole record as text, with a header about the app and the song open. */
export function logReport(header = []) {
  return [...header, '', ...entries.map((e) => `${stamp(e.time)} ${e.level.toUpperCase().padEnd(6)} ${e.text}`)].join('\n');
}
