# Scylla

Google Calendar scheduling app (Next.js) that also exposes an MCP server so AI agents can schedule meetings, manage teams, projects and tasks.

**Read `PROJECT.md` first** (commands, layer map, domains, non-obvious rules, and "touching X → read docs/domains/X.md"). It is a short index; open the linked domain doc before changing that domain.

## Agents & skills

- Canonical agent prompts: `.ai/agents/<name>.md` (plain markdown). Thin wrappers: `.claude/agents/`, `.opencode/agents/`.
- Claude Code: agents in `.claude/agents/` are dispatched with the `Agent` tool.
- Codex: read `.ai/agents/<name>.md` and pass it as the prompt to `spawn_agent` (needs `multi_agent = true` in `.codex/config.toml`).
- OpenCode: `@`-mention the agent (e.g. `@react-dev`); the prompt loads from `.opencode/agents/<name>.md`.
- Antigravity: load `.ai/agents/<name>.md`, register it with `define_subagent`, dispatch with `invoke_subagent`.
- Generic workflow skills (TDD, brainstorming, systematic-debugging, ...) come from the globally installed Superpowers, not this repo. Claude Code: `claude plugin install superpowers`; other tools: install per their docs (e.g. `~/.agents/skills/`).

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
