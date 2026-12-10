# Changelog

All notable changes to JobTrace are documented in this file.

## [1.1.0] - 2026-12-10

### Added
- **Dual-vertex opening timeline and timeframe window (`7d` default):**
  - Default the dashboard timeline to openings from the last 7 days (`Last 7d`) on load while keeping full 30-day history available.
  - Add a compact dropup trigger (`Timeframe Window`) on the bottom bar with quick presets (`All open`, `2h`, `6h`, `24h`, `2d`, `7d`, `Custom`), `From` and `To` local datetime inputs, a `Now` helper, `Still open at end time` vs `Include closed in range` scope choices, and `Reset to 7d`.
  - Support two independently adjustable track vertices (`Opening window start` and `Opening history time`) plus draggable middle range panning, with the dropup button label updating dynamically (`Last 2d`, `Last 2h`, `9d range`, etc.).
- **30-day timeline history and live polling:**
  - Track open/closed/reopened intervals in SQLite `job_periods` via triggers and expose them from `GET /api/state?history=true`.
  - Poll `/api/state?history=true` every 15 seconds while visible, tick server-offset time locally every second for instant deadline expiry, fade expired pins out in place without resetting zoom or coordinates, and show a recoverable banner on refresh errors.
  - Add timeline unit tests (`frontend/tests/timeline.test.mjs`) and Playwright browser regression tests (`frontend/tests/browser/timeline.spec.ts`), wired into CI and release workflows.
- **2-pass AI recruiter intelligence, compensation, and deadlines:**
  - Combine 0-token heuristic triage with batched semantic LLM scoring, surfacing `matched_skills`, `missing_skills`, `seniority_fit`, and `advice` in the job card.
  - Make scoring and triage dynamically driven by parsed resume details with multi-persona switching (`/api/personas`, `/api/personas/active`).
  - Extract salary/compensation ranges (`salary.py`) and application deadlines (`deadline.py`) with automatic closure of elapsed postings.
- **12-hour liveness verification, country presets, logging, and webhook ingestion:**
  - Verify live URLs for archived/closed text in HTTP 200 responses with 0 AI tokens (`verifier.py`), treating HTTP 403/429 and 5xx errors as unverified.
  - Add country-aware location matching (`geo.py`), India company presets (`presets.py`), runtime numeric limit clamping (`limits.py`), rotating/daily secret-redacting file logging (`applog.py`), and `POST /api/jobs/ingest`.
  - Add zero-IO `/health`, `/healthz`, and `/api/health` endpoints for Docker health checks.

### Changed & Fixed
- Sort `"Most Recent"` in the Explore drawer by exact `openedAt` timestamp so sub-day openings (`2h`, `6h`) rank accurately, and break `/api/state?history=true` score ties with `first_seen DESC`.
- Skip live URL verification on closed or historical job card views.
- Render weekly digests directly from SQLite rows, mark jobs notified only after delivery, retry failed scheduler runs after 5 minutes, roll back failed upsert batches, return HTTP 503 with `Retry-After: 5` on SQLite lock contention, and prevent replayed webhooks from reopening closed/discarded jobs.
- Replace PyMuPDF with pure-Python `pypdf`, bind Docker containers to `0.0.0.0`, document `JOBTRACE_PORT` in `.env.example`, and harden `pip` install timeouts/retries in `Dockerfile`.

## [1.0.0] - 2026-10-22

### Added
- Direct ATS adapters for Greenhouse, Lever, Ashby, Workable, Workday, Oracle Recruiting Cloud, and Atlassian, plus Remotive and Arbeitnow discovery feeds.
- SQLite (`jobtrace.db`) + FTS5 full-text search with presence tracking and URL tracking-parameter normalization.
- Seniority, location, and relevance gates with token-budgeted batch scoring (`xkiro`, `openai`, `openrouter`, `ollama`, `cursor`, `jev`, offline `local` matcher).
- Telegram daily alerts and weekly digests with 4096-character chunking and HTML escaping.
- React 19 + Vite + Tailwind Opportunity Map dashboard, guided onboarding, settings/profile dialogs, cross-platform CLI/daemon (`start.*` / `stop.*` / `run.ps1`), and Docker Compose / GHCR release automation.
