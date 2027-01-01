# Changelog

This project follows [Keep a Changelog](https://keepachangelog.com) and [Semantic Versioning](https://semver.org).

## Unreleased

### Added

- GitHub sign-in for a single owner
- Database schema with sprint, capacity, goal and Doing limits enforced in Postgres
- Idempotent, audited, all-or-nothing changes
- Draft plans with versions, and a commit that creates the sprint in one step
- Brainstorm with Claude: a chat beside the draft, suggestions decided one by one, and cost caps per plan and month
- Board with mouse, touch and keyboard moves, custom columns, blocked notes and sprint goals
- Parking lot and to-dos
- Custom sprints: a name, any start day, 1 to 4 weeks, and limits for goals, Doing and planned time
- Light and dark mode
- Sprint close: a decision for every unfinished note, goals met or not met, and a short review, saved in one step
- Past sprints, compared with the plan that was committed
- A "to carry" list that must be empty before the next sprint starts
- Sprint settings on the first screen of a new planner
- A colour for each note
- Backup, restore and permanent erase commands, and a JSON export
- Guide for Vercel and Neon
- Demo with Docker Compose

### Changed

- The light and dark mode switch is an icon

### Fixed

- On a phone, a message no longer covers the button that has to be pressed again
- A note dragged to a column tab on a scrolled phone page reaches it, and the tab no longer slides away
- A stranger's request to Claude is refused before its contents are read
- Two quick changes in a row no longer conflict with each other
- Notes slide to their new place instead of jumping, and no longer tilt the other way when others move
