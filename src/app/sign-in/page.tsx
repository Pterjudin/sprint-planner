import { redirect } from 'next/navigation';
import { getOwner } from '@/server/owner';
import { ThemeSwitch } from '../ui/theme-switch';
import { GitHubButton } from './github-button';

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  if (await getOwner()) redirect('/');
  const { error } = await searchParams;
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 px-4">
      <h1 className="text-3xl font-bold">Sprint planner</h1>
      <p>This planner belongs to one person. Only its owner can sign in.</p>
      {error && <p role="alert">Sign-in did not work. Use the owner&apos;s GitHub account.</p>}
      {process.env.APP_BUILD === 'demo' ? (
        <form action="/api/demo/sign-in" method="post">
          <button className="w-full rounded-md bg-paper px-5 py-3 font-bold text-ink">
            Open the demo
          </button>
        </form>
      ) : (
        <GitHubButton />
      )}
      <div>
        <ThemeSwitch />
      </div>
    </main>
  );
}
