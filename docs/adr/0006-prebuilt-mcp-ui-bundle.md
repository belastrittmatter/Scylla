# 0006. Commit a prebuilt MCP UI bundle

- Status: Accepted
- Date: 2026-10-30

## Context

MCP Apps UI views (agenda, schedule comparison, task board) are React apps in `src/components/mcp-ui/`. Compiling them at request time shelled out to `bun`, which failed on serverless hosts (`spawn bun ENOENT`, #17).

## Decision

Bundle the views with `scripts/bundle-mcp-ui.ts` into the committed `src/utils/mcp-ui-bundle.json`. `src/utils/mcp-ui-builder.ts` serves that bundle in production or when Bun is absent, and recompiles only in development when sources change. `package.json` `prebuild` runs `build:mcp-ui` when Bun exists.

## Consequences

- Production never spawns a compiler.
- The JSON (about 2 MB) is committed: after editing `src/components/mcp-ui/**` run `bun run build:mcp-ui` and commit it, or production serves the old UI.
- `bun run build` rewrites the file as a side effect; revert that drift unless the UI changed.

## References

Issue #17; commits `af259d4`, `63ab800`. Domain doc: `docs/domains/agent-mcp.md`.
