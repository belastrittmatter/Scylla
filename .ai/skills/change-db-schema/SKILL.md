---
name: change-db-schema
description: Use when changing the database schema (the "DB migration" workflow): adding or altering tables, columns, indexes or relations in src/db/schema. This repo has no migration files; schema changes are applied with drizzle-kit push.
---

# Change the DB schema (push-based, no migrations)

There is no `drizzle/` directory and nothing runs `db:generate` or `db:migrate`. Schema changes are applied with `drizzle-kit push` (`bun run db:push`; CI uses `bun run db:push --force` on a fresh `postgres:16-alpine`). Read the domain doc that owns the table first.

## Steps

1. **Failing test first** in `tests/db/` or the relevant `tests/services/` file (needs Postgres; start it with `bun run db:up` or see `AGENTS.md` for the test DB variables).
2. **Edit the schema** in `src/db/schema/<domain>.ts` (`booking`, `rooms`, `meeting-invite`, `tasks`, `teams`, `auth*`). Add relations in `src/db/schema/relations.ts`, export new tables and types from `src/db/schema/index.ts` / `types.ts`.
3. **Review the DDL**: `bunx drizzle-kit export` (compare before and after) or `bun run db:push --verbose --strict`. Watch drizzle's rename-versus-drop prompts and data-loss warnings; a rename is a drop plus add unless confirmed.
4. **Apply locally**: `bun run db:push`, then `bun run db:seed` if defaults changed.
5. **Update seed and fixtures**: `src/db/seed.ts` (idempotent upserts, covered by `tests/db/seed.test.ts`), plus services and mocks that build rows.
6. **Auth tables** (`src/db/schema/auth*.ts`) are "better-auth generated + hand edits". Prefer `user.additionalFields` in `src/lib/auth.ts` for new user columns. If you must regenerate, `bun run db:auth-generate` writes to the gitignored `.better-auth/schema.generated.ts`: diff it and merge by hand, never copy it over. See `docs/domains/auth.md` for the known CLI crash.
7. **Verify**: `bun run typecheck && bun run lint && bun test tests/db tests/services` (and `tests/api` if routes use the table).

## Notes for the PR

- State that the change is push-based: existing databases receive it via `db:push`; destructive changes (drop or retype a column) need a manual data plan.
- Update the domain doc's data-model section; CI warns via doc-drift if the doc is untouched.
