'use client';

import { useState } from 'react';

export function ExportButton({ today }: { today: string }) {
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');
  const [problem, setProblem] = useState<string | null>(null);

  async function download() {
    setState('busy');
    setProblem(null);
    try {
      const response = await fetch('/api/export', { method: 'POST' });
      if (!response.ok) {
        const { message } = (await response.json()) as { message: string };
        setProblem(message);
        setState('idle');
        return;
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = `sprint-planner-${today}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setState('done');
    } catch {
      setProblem('The export did not finish, so no file was saved. Try again.');
      setState('idle');
    }
  }

  return (
    <section aria-label="Your data" className="paper flex flex-col gap-3">
      <h2 className="font-bold">Your data</h2>
      <p>
        One JSON file with your goals, sprints, notes, to-dos, ideas, chats and full history. It
        cannot be loaded back in. To be able to restore, make a backup, as the README explains.
      </p>
      <button className="btn-main" disabled={state === 'busy'} onClick={() => void download()}>
        {state === 'busy' ? 'Preparing…' : 'Download everything as JSON'}
      </button>
      <p role={problem ? 'alert' : 'status'}>{problem ?? (state === 'done' && 'Downloaded.')}</p>
    </section>
  );
}
