const preference = window.matchMedia('(prefers-color-scheme: dark)');
const root = document.documentElement;
const key = 'byte39-theme';

try {
  const saved = localStorage.getItem(key);
  if (saved === 'dark' || saved === 'light') root.dataset.theme = saved;
} catch {
  // The site still follows the system setting when storage is unavailable.
}

document.addEventListener('DOMContentLoaded', () => {
  const button = document.querySelector('[data-theme-toggle]');
  if (!button) return;
  const active = () => root.dataset.theme ?? (preference.matches ? 'dark' : 'light');
  function update() {
    const next = active() === 'dark' ? 'light' : 'dark';
    button.textContent = next === 'light' ? 'Light' : 'Dark';
    button.setAttribute('aria-label', `Use ${next} theme`);
  }
  button.addEventListener('click', () => {
    const next = active() === 'dark' ? 'light' : 'dark';
    root.dataset.theme = next;
    try { localStorage.setItem(key, next); } catch {}
    update();
  });
  preference.addEventListener('change', update);
  update();
  button.hidden = false;
});
