# Separate notes from sprint placements

Status: accepted, January 2027

## Context

A note can be carried into a later sprint, but a closed sprint and its results must never change.

## Decision

A `notes` row is the note itself. Each time it enters a sprint it gets a `sprint_notes` row with that sprint's goal, column, estimate and outcome.

## Consequences

Closed placements are frozen by triggers. Reading the board needs a join.
