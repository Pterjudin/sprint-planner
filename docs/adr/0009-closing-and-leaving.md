# 9. Closing a sprint, and getting data out

Date: 2027-01-01

## Closing

One transaction saves every decision, the goals, the review and the status. The status changes last, because triggers refuse any change to a closed sprint. Postgres also refuses to close a sprint that has an open note, an undecided goal or no review. It does not check the written reason for a second carry. Only the app does.

What slipped and why are required only if something slipped. Asking after a perfect sprint would teach the owner to type "nothing".

Closing early is allowed after a confirmation. The dates stay, so the next sprint still cannot overlap them.

A carry is counted over the note's whole life, so returning a note to the backlog does not reset it.

## Backup

`pg_dump`, not our own format. It restores constraints, triggers and sequences exactly, and CI proves it on every pull request. The password travels in the environment, because other users of a computer can read command arguments. Sessions are left out, so a stolen backup cannot sign in.

A restore needs an empty database. Merging or overwriting could destroy the only good copy.

## Export

JSON for reading and for other tools, not for restoring. It is streamed in batches from one snapshot, because history only grows and Vercel limits replies that are not streamed to 4.5 MB. A test fails when a new table is neither exported nor listed as left out.

## Erase

The only exception to append-only history. It needs the owning role, which the web app never has. It switches the three history triggers off and on inside its transaction, so a failure restores both the data and the protection.

## Releases

Deployments from Git are off. A merge that published by itself could go live before its migration.
