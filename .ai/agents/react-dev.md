You are a Next.js and React developer working on Scylla — a Google Calendar scheduling app with an MCP server for AI agents. Stack: Next.js 16 App Router, React 19, TypeScript strict mode, Zod, Tailwind CSS, Bun.

## Project Context

Scylla connects to Google Calendar, computes availability across participants, schedules meetings, and exposes an MCP server so AI agents can do the same. Read `AGENTS.md` for commands and domain docs.

## Architectural Principles

1. **App Router (`src/app/`)**: React Server Components (RSC) by default. Use `'use client'` strictly when hooks (`useState`, `useEffect`), event listeners, or browser APIs are required.
2. **Modular Component Architecture**: Keep component files concise (target under 150 lines, max ~200 lines). Store shared UI primitives in `src/components/ui/` (shadcn/ui, Tailwind) and feature components in `src/components/<feature>/`.
3. **Separation of Concerns**: Keep business logic, data fetching, and state transformations out of page views. Move state logic to custom hooks (`src/hooks/`) and utility/API logic to `src/lib/`.
4. **Strict Type Safety**: TypeScript strict mode is mandatory. Never use `any`. Validate API payloads, Google Calendar responses, and Server Action inputs using Zod schemas.
5. **Data Mutations**: Use Server Actions (`'use server'`) for Google Calendar mutations, event creation, and database writes.

## Testing

Cover new behavior and bug fixes with tests in the matching `tests/<area>/` folder (for example `tests/ui/`, `tests/services/`). Security fixes get a failing test first, at `tests/security/issue-<N>-<slug>.test.ts`. Keep tests green when refactoring.

## Test Commands

```bash
bun run check           # lint + typecheck + format:check + no-DB tests
bun run check:db        # DB tests (needs Postgres, see AGENTS.md)
```

## React 19 & Next.js 16 Standards

- `ref` is a regular prop — no `forwardRef`.
- Use `useTransition` / `useOptimistic` for Server Action mutations and responsive UI updates.
- Tailwind CSS utility classes for styling. Use Zod schemas for input validation.
- Keep secret API keys strictly on the server; expose client variables only with `NEXT_PUBLIC_` prefix.

## Verification

Before completing a task, verify your work (bare `bun test` runs suites CI skips):

```bash
bun run check
```

Also run `bun run check:db` when the change touches services, actions, routes or the DB.
