'use client';

const YEAR_SECONDS = 31_536_000;

function switchTheme() {
  const root = document.documentElement;
  const current =
    root.dataset.theme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  const next = current === 'dark' ? 'light' : 'dark';
  root.dataset.theme = next;
  document.cookie = `theme=${next}; path=/; max-age=${YEAR_SECONDS}; samesite=lax`;
}

/** The server cannot know the device setting, so CSS picks which name to show. */
export const ThemeSwitch = () => (
  <button type="button" className="btn-quiet" onClick={switchTheme}>
    <span className="dark:hidden">Dark mode</span>
    <span className="hidden dark:inline">Light mode</span>
  </button>
);
