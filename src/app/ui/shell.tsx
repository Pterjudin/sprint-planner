import Link from 'next/link';
import type { ReactNode } from 'react';
import { ChangesProvider } from './changes';
import { ParkIdea } from './park-idea';
import { ThemeSwitch } from './theme-switch';

const PAGES = [
  { href: '/', name: 'Board' },
  { href: '/todos', name: 'To-dos' },
  { href: '/plan', name: 'Plan' },
  { href: '/settings', name: 'Settings' },
];

export function Shell({ current, children }: { current: string; children: ReactNode }) {
  return (
    <ChangesProvider>
      <div className="mat flex min-h-dvh flex-col gap-5 px-4 pt-4 pb-24 lg:px-8 lg:pb-10">
        <div className="flex items-center justify-between gap-4">
          <nav aria-label="Main" className="main-nav">
            {PAGES.map(({ href, name }) => (
              <Link key={href} href={href} aria-current={name === current ? 'page' : undefined}>
                {name}
              </Link>
            ))}
          </nav>
          <div className="flex grow items-center justify-end gap-4">
            <ThemeSwitch />
            <ParkIdea />
          </div>
        </div>
        {children}
      </div>
    </ChangesProvider>
  );
}
