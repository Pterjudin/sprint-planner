# The demo login exists only in demo builds

Status: accepted, January 2027

## Context

The demo must start with one command and no accounts, while production must have no local login that could be switched on.

## Decision

Demo code lives in `src/demo` and `*.demo.ts`. Only `APP_BUILD=demo` compiles it. It also refuses to start off localhost, on Vercel, or with a database not marked as a demo.

## Consequences

CI checks that a production build does not contain it. Browser tests run against the demo build.
