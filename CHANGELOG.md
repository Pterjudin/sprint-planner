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
- Demo with Docker Compose

### Fixed

- Two quick changes in a row no longer conflict with each other
- Notes slide to their new place instead of jumping, and no longer tilt the other way when others move
