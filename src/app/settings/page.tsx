import Link from 'next/link';
import { db } from '@/db/client';
import { planner } from '@/db/schema';
import { read, requireOwner } from '@/server/owner';
import { TimezoneForm } from './timezone-form';

export default async function SettingsPage() {
  await requireOwner();
  const settings = await read('settings', async () => (await db().select().from(planner))[0]);
  if (!settings) throw new Error('The planner could not load this.');
  return (
    <main className="mx-auto flex max-w-xl flex-col gap-6 px-4 py-12">
      <Link href="/" className="self-start underline underline-offset-4">
        Back
      </Link>
      <h1 className="text-3xl font-bold">Settings</h1>
      <TimezoneForm
        timezone={settings.timezone}
        version={settings.version}
        options={Intl.supportedValuesOf('timeZone')}
      />
    </main>
  );
}
