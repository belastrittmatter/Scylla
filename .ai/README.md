# .ai

Tool-neutral agent prompts (`agents/`) and skills (`skills/`). `AGENTS.md` at the repo root is the entry point; this file only says how each tool loads these.

## Agents

Canonical prompts: `.ai/agents/<name>.md` (plain markdown). Thin wrappers: `.claude/agents/`, `.opencode/agents/`.

- Claude Code: agents in `.claude/agents/` are dispatched with the `Agent` tool.
- Codex: read `.ai/agents/<name>.md` and pass it as the prompt to `spawn_agent` (needs `multi_agent = true` in `.codex/config.toml`).
- OpenCode: `@`-mention the agent (e.g. `@react-dev`); the prompt loads from `.opencode/agents/<name>.md`.
- Antigravity: load `.ai/agents/<name>.md`, register it with `define_subagent`, dispatch with `invoke_subagent`.
