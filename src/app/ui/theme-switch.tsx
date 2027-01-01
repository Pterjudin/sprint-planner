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

const MODES = [
  {
    name: 'Dark mode',
    shown: 'dark:hidden',
    icon: 'M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5a8.5 8.5 0 1 0 10.7 10.7Z',
  },
  {
    name: 'Light mode',
    shown: 'hidden dark:inline',
    icon: 'M12 7.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9ZM12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  },
];

/** The server cannot know the device setting, so CSS picks which icon to show. */
export const ThemeSwitch = () => (
  <button
    type="button"
    className="flex size-11 flex-none items-center justify-center rounded-md"
    onClick={switchTheme}
  >
    {MODES.map(({ name, shown, icon }) => (
      <span key={name} title={name} className={shown}>
        <span className="sr-only">{name}</span>
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className="size-6 fill-none stroke-current stroke-2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d={icon} />
        </svg>
      </span>
    ))}
  </button>
);
