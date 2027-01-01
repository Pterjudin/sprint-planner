# Drag and drop with dnd-kit

Status: accepted, January 2027

## Context

Notes must move by mouse, touch and keyboard under a strict content security policy. The older `@dnd-kit/core` is no longer developed. Its replacement, `@dnd-kit/react`, is below version 1.0.

## Decision

Use `@dnd-kit/react`, pinned to an exact version, and pass it the page's CSP nonce for the styles it injects. Every move is also possible through the "Move to" button, which does not use dnd-kit. On a phone only one column is visible, so notes are dropped on the column tabs.

## Consequences

A dnd-kit upgrade needs the browser tests, which drag with a real mouse, touch events and keys. If the library fails, the board still works.
