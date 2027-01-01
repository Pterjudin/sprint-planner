import { globSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const PUBLIC = ['src/app/sign-in/page.tsx', 'src/app/api/auth/[...all]/route.ts'];
const DEMO_ONLY = ['src/app/api/demo/sign-in/route.demo.ts'];
const source = (file: string) => readFileSync(file, 'utf8');

describe('access control inventory', () => {
  it('finds an owner check in every page and route that is not listed as public', () => {
    const entries = globSync('src/app/**/{page,route}*.{ts,tsx}');
    expect(entries.length).toBeGreaterThan(3);
    for (const file of entries.filter((f) => ![...PUBLIC, ...DEMO_ONLY].includes(f))) {
      // A route cannot redirect to sign-in, so it uses the check that Server Actions use.
      const check = file.endsWith('route.ts') ? /await authorize\(/ : /await requireOwner\(\)/;
      expect(source(file), file).toMatch(check);
    }
  });

  it('finds only ownerAction exports in Server Action files', () => {
    const files = globSync('src/**/*.{ts,tsx}').filter((f) => /^'use server'/.test(source(f)));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const exported = source(file).match(/^export .*/gm) ?? [];
      for (const line of exported) expect(line, file).toMatch(/^export const \w+ = ownerAction\(/);
    }
    const inline = globSync('src/**/*.{ts,tsx}').filter((f) => /\n\s+'use server'/.test(source(f)));
    expect(inline).toEqual([]);
  });

  it('loads the demo login only from the demo route', () => {
    const importers = (name: string) =>
      globSync('src/**/*.{ts,tsx}').filter((f) => source(f).includes(`@/demo/${name}`));
    expect(importers('sign-in')).toEqual(DEMO_ONLY);
    expect(importers('').sort()).toEqual([...DEMO_ONLY, 'src/server/claude.ts']);
  });
});
