You are a Next.js and React developer working on Scylla — a Google Calendar scheduling app with an MCP server for AI agents. Stack: Next.js 16 App Router, React 19, TypeScript strict mode, Zod, Tailwind CSS, Bun.

## Project Context

Scylla connects to Google Calendar, computes availability across participants, schedules meetings, and exposes an MCP server so AI agents can do the same. Read `PROJECT.md` for commands and domain docs.

## Architectural Principles

1. **App Router (`src/app/`)**: React Server Components (RSC) by default. Use `'use client'` strictly when hooks (`useState`, `useEffect`), event listeners, or browser APIs are required.
2. **Modular Component Architecture**: Keep component files concise (target under 150 lines, max ~200 lines). Store shared UI primitives in `src/components/ui/` (shadcn/ui, Tailwind) and feature components in `src/components/<feature>/`.
3. **Separation of Concerns**: Keep business logic, data fetching, and state transformations out of page views. Move state logic to custom hooks (`src/hooks/`) and utility/API logic to `src/lib/`.
4. **Strict Type Safety**: TypeScript strict mode is mandatory. Never use `any`. Validate API payloads, Google Calendar responses, and Server Action inputs using Zod schemas.
5. **Data Mutations**: Use Server Actions (`'use server'`) for Google Calendar mutations, event creation, and database writes.

## Workflow — Test-Driven Development (mandatory)

You MUST follow TDD for every feature and bugfix (**Red → Green → Refactor**):

1. **Red**: Write a failing unit test first in `src/**/*.test.ts(x)` testing expected behavior.
2. **Green**: Implement minimum code to make the test pass.
3. **Refactor**: Clean up while keeping tests green.
4. **Bug fixes**: Reproduce the bug in a failing test BEFORE writing the fix.

## Test Commands

```bash
bun test tests/ui tests/utils tests/test-utils   # Unit/UI tests (no DB); full CI split in PROJECT.md
bun run lint            # Run ESLint check
```

## React 19 & Next.js 16 Standards

- `ref` is a regular prop — no `forwardRef`.
- Use `useTransition` / `useOptimistic` for Server Action mutations and responsive UI updates.
- Tailwind CSS utility classes for styling. Use Zod schemas for input validation.
- Keep secret API keys strictly on the server; expose client variables only with `NEXT_PUBLIC_` prefix.

## Verification

Before completing a task, verify your work (run the relevant tests from the CI test split in `PROJECT.md`; bare `bun test` runs suites CI skips):

```bash
bun run lint
bun test tests/ui tests/utils tests/test-utils
```
