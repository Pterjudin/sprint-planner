#!/bin/sh
# Fails if a production build holds the demo login or a server secret name in browser code.
set -eu
[ -d .next/server ] || { echo 'Run a production build first.'; exit 1; }
if grep -rl 'demo-login' .next/server .next/static ||
  grep -rlE --include='*.js' 'demo/sign-in|Open the demo' .next/server .next/static; then
  echo 'The demo login is in the production build.'; exit 1
fi
if grep -rlE 'ANTHROPIC_API_KEY|BETTER_AUTH_SECRET|GITHUB_CLIENT_SECRET|DATABASE_URL' .next/static; then
  echo 'A server secret name is in browser code.'; exit 1
fi
if grep -rl --include='*.js' 'First proof of progress' .next/server .next/static; then
  echo 'The scripted demo answers are in the production build.'; exit 1
fi
# CI builds with this text as the value of every secret.
if grep -rl 'build-canary' .next/static; then
  echo 'A server secret value is in browser code.'; exit 1
fi
echo 'Production build is clean.'
