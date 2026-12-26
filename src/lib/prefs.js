// Small choices about how the app looks and behaves on this PC (theme, the
// last Perform layout). Kept in the browser's own storage; losing them is harmless.
const KEY = 'chartshift.prefs';

function read() {
  try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
}

export const getPref = (name, fallback) => {
  const value = read()[name];
  return value === undefined || typeof value !== typeof fallback ? fallback : value;
};

export function setPref(name, value) {
  try { localStorage.setItem(KEY, JSON.stringify({ ...read(), [name]: value })); } catch { /* not kept this time */ }
}

export const THEMES = ['system', 'light', 'dark'];

/** Puts the chosen theme on the page; "system" follows Windows as it changes. */
export function applyTheme(theme = getPref('theme', 'system')) {
  const dark = theme === 'dark' || (theme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}

export function watchTheme() {
  applyTheme();
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme());
}
