import type { Metadata } from 'next';
import { Hanken_Grotesk } from 'next/font/google';
import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import './globals.css';

const hanken = Hanken_Grotesk({ subsets: ['latin'], variable: '--font-hanken' });

export const metadata: Metadata = {
  title: 'Sprint planner',
  robots: { index: false, follow: false },
};

// A static page cannot carry the per-request CSP nonce.
export const dynamic = 'force-dynamic';

export default async function RootLayout({ children }: { children: ReactNode }) {
  const theme = (await cookies()).get('theme')?.value;
  return (
    <html
      lang="en-GB"
      className={hanken.variable}
      // Without a choice, the page follows the device.
      data-theme={theme === 'light' || theme === 'dark' ? theme : undefined}
    >
      <body className="font-sans antialiased">{children}</body>
    </html>
  );
}
