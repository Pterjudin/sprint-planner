'use client';

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className="mx-auto flex max-w-xl flex-col items-start gap-4 px-4 py-12">
      <h1 className="text-3xl font-bold">This page did not load</h1>
      <p>Your data has not changed. Try again in a moment.</p>
      <button onClick={reset} className="rounded-md bg-paper px-5 py-3 font-bold text-ink">
        Try again
      </button>
    </main>
  );
}
