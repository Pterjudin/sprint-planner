# Custom sprints

Status: accepted, January 2027

## Context

The first design fixed every sprint at 14 days from a Monday, with at most 3 goals, 3 notes in Doing and 80% of free time planned. The owner wants to choose the length, start day, name and limits.

## Decision

- Each sprint stores its own settings. A new plan copies them from the last sprint, except the name, so nothing needs setting up.
- A sprint lasts 1 to 4 whole weeks. Whole weeks keep the chosen weekday from one sprint to the next.
- Goals and Doing can each be limited to 1 to 6. Planned time can be 50% to 100%, in steps of 10.
- Dates can change until the sprint starts. The name, hours and limits can change until it closes.
- A limit cannot drop below what the sprint already holds. The app says what to move first.
- Limits are checked in the domain, and again by deferred triggers that lock the sprint and count its rows.

## Consequences

Slots no longer prove a limit, because a lowered limit can leave a high slot in use. They only keep goal colours and Doing places unique, so the count decides.

A running sprint cannot be made longer. Extending it would be a way around closing it.
