'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { saveTimezone } from './actions';

type Props = { timezone: string; version: number; options: string[] };

export function TimezoneForm({ timezone, version, options }: Props) {
  const router = useRouter();
  const [value, setValue] = useState(timezone);
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  // One key per attempt: a retry after a lost reply must not save twice.
  const key = useRef<string | null>(null);

  async function save() {
    setSaving(true);
    setMessage(null);
    key.current ??= crypto.randomUUID();
    try {
      const result = await saveTimezone(key.current, {
        timezone: value,
        expectedVersion: version,
      });
      key.current = null;
      if (result.ok) {
        setMessage({ text: 'Timezone saved.', failed: false });
      } else if (result.error.code === 'conflict') {
        setMessage({
          text: 'This changed in another tab. The latest version is loaded now, so try again.',
          failed: true,
        });
      } else {
        setMessage({ text: result.error.message, failed: true });
      }
      router.refresh();
    } catch {
      setMessage({ text: 'The planner could not be reached. Try again.', failed: true });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      className="flex flex-col gap-3 rounded-md bg-white p-5 text-ink"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <label htmlFor="timezone" className="font-bold">
        Timezone
      </label>
      <select
        id="timezone"
        className="min-h-11 rounded-md border border-ink/60 bg-white px-3"
        value={value}
        onChange={(event) => {
          key.current = null;
          setValue(event.target.value);
        }}
      >
        {(options.includes(timezone) ? options : [timezone, ...options]).map((option) => (
          <option key={option}>{option}</option>
        ))}
      </select>
      <button
        disabled={saving}
        className="min-h-11 rounded-md bg-mat px-5 font-bold text-white disabled:opacity-80"
      >
        {saving ? 'Saving…' : 'Save timezone'}
      </button>
      <p role={message?.failed ? 'alert' : 'status'}>{message?.text}</p>
    </form>
  );
}
