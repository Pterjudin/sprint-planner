// Better Auth's own browser client names server secrets in its bundle, and two requests do not need it.
export async function postAuth(path: string, body: object = {}): Promise<unknown> {
  const response = await fetch(`/api/auth/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`Sign-in service answered ${response.status}.`);
  return response.json();
}

export async function openGitHubSignIn() {
  const reply = await postAuth('sign-in/social', {
    provider: 'github',
    callbackURL: '/',
    errorCallbackURL: '/sign-in',
  });
  const url = (reply as { url?: unknown }).url;
  if (typeof url !== 'string' || !url.startsWith('https://github.com/')) {
    throw new Error('Sign-in service gave no GitHub address.');
  }
  window.location.assign(url);
}
