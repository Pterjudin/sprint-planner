'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { postAuth } from './auth-client';

export function SignOutButton() {
  const router = useRouter();
  const [failed, setFailed] = useState(false);
  return (
    <>
      <button
        type="button"
        className="btn-quiet"
        onClick={async () => {
          try {
            await postAuth('sign-out');
            router.replace('/sign-in');
            router.refresh();
          } catch {
            setFailed(true);
          }
        }}
      >
        Sign out
      </button>
      {failed && <p role="alert">You are still signed in. Try again.</p>}
    </>
  );
}
