import { db } from '@/db/client';
import { planner } from '@/db/schema';
import { todayIn } from '@/domain/dates';
import { read, requireOwner } from '@/server/owner';
import { SignOutButton } from '../sign-out-button';
import { Shell } from '../ui/shell';
import { ExportButton } from './export-button';
import { TimezoneForm } from './timezone-form';

export default async function SettingsPage() {
  await requireOwner();
  const settings = await read('settings', async () => (await db().select().from(planner))[0]);
  if (!settings) throw new Error('The planner could not load this.');
  return (
    <Shell current="Settings">
      <main className="flex w-full max-w-xl flex-col gap-6 self-center">
        <h1 className="text-3xl font-bold">Settings</h1>
        <TimezoneForm
          timezone={settings.timezone}
          version={settings.version}
          options={Intl.supportedValuesOf('timeZone')}
        />
        <ExportButton today={todayIn(settings.timezone, new Date())} />
        <div className="self-start">
          <SignOutButton />
        </div>
      </main>
    </Shell>
  );
}
