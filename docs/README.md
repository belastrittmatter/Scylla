# Docs

Start from `AGENTS.md` (repo root); it routes you to the right page here.

- `domains/`: current-state docs, one per domain (invariants, authorization model, gotchas, plus the few files and tests to start from). Each starts with a `Code paths:` line; when you change those paths, update the page.
  - `booking.md`, `meeting-invite.md`, `calendar-google-sync.md`
  - `team.md`, `task.md`, `project.md`
  - `agent-mcp.md`, `auth.md`
- `adr/`: architecture decision records (why things are the way they are). Index and template in `adr/README.md`.
- `presentations/`: talk material such as `mcp-deep-dive.md`. May be out of date; never treat it as a spec.

"Known issue (unfixed)" in a domain doc marks a real bug or gap that was documented, not fixed.

- [guardrails.md](guardrails.md): lint and structure-test guardrails, allowlists.
