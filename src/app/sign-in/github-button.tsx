'use client';

import { useState } from 'react';
import { openGitHubSignIn } from '../auth-client';

export function GitHubButton() {
  const [state, setState] = useState<'idle' | 'working' | 'failed'>('idle');
  return (
    <>
      <button
        type="button"
        disabled={state === 'working'}
        className="rounded-md bg-paper px-5 py-3 font-bold text-ink disabled:opacity-80"
        onClick={async () => {
          setState('working');
          try {
            await openGitHubSignIn();
          } catch {
            setState('failed');
          }
        }}
      >
        {state === 'working' ? 'Opening GitHub…' : 'Sign in with GitHub'}
      </button>
      {state === 'failed' && <p role="alert">GitHub could not be reached. Try again.</p>}
    </>
  );
}
