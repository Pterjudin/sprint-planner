# One lock for every write

Status: accepted, January 2027

## Context

Limits must hold when requests race. The app has one owner, so write throughput does not matter.

## Decision

Every mutation starts by locking the single `planner` row. Constraints and deferred triggers check the same limits again at commit.

## Consequences

App mutations cannot deadlock with each other or race past a limit. Writes queue, so no external call may happen while the lock is held.
