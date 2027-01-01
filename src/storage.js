// localStorage may be missing or throw (private mode, sandboxes): always guarded.
const KEY = 'gangsempit.';
export function load(name, fallback) {
  try { return JSON.parse(localStorage.getItem(KEY + name)) ?? fallback; } catch { return fallback; }
}
export function save(name, value) {
  try { localStorage.setItem(KEY + name, JSON.stringify(value)); } catch { /* keep playing */ }
}
export function record(dist, combo) {
  const entry = { d: Math.floor(dist), combo, at: Date.now() };
  const list = [...load('scores', []), entry].sort((a, b) => b.d - a.d).slice(0, 10);
  save('scores', list);
  return { list, entry };
}
