---
name: change-db-schema
description: Editing src/db/schema/** to add or alter tables, columns, indexes or relations (the "DB migration" workflow). This repo has no migration files; schema changes are applied with drizzle-kit push.
---

# Change the DB schema (push-based, no migrations)

There is no `drizzle/` directory and nothing runs `db:generate` or `db:migrate`. Schema changes are applied with `drizzle-kit push` (`bun run db:push`; CI uses `bun run db:push --force` on a fresh `postgres:16-alpine`). Read the domain doc that owns the table first.

## Steps

1. **Edit the schema** in `src/db/schema/<domain>.ts` (`booking`, `rooms`, `meeting-invite`, `tasks`, `teams`, `auth*`). Add relations in `src/db/schema/relations.ts`, export new tables and types from `src/db/schema/index.ts` / `types.ts`.
2. **Review the DDL**: `bunx drizzle-kit export` (compare before and after) or `bun run db:push --verbose --strict`. Watch drizzle's rename-versus-drop prompts and data-loss warnings; a rename is a drop plus add unless confirmed.
3. **Apply locally**: `bun run db:push`, then `bun run db:seed` if defaults changed.
4. **Update seed and fixtures**: `src/db/seed.ts` (idempotent upserts, covered by `tests/db/seed.test.ts`), plus services and mocks that build rows.
5. **Auth tables** (`src/db/schema/auth*.ts`) are "better-auth generated + hand edits". Prefer `user.additionalFields` in `src/lib/auth.ts` for new user columns. If you must regenerate, `bun run db:auth-generate` writes to the gitignored `.better-auth/schema.generated.ts`: diff it and merge by hand, never copy it over. See `docs/domains/auth.md` for the known CLI crash.
6. **Tests** in `tests/db/` or the relevant `tests/services/` file (needs Postgres; start it with `bun run db:up` or see `AGENTS.md` for the test DB variables).
7. **Verify**: `bun run typecheck && bun run lint && bun test tests/db tests/services` (and `tests/api` if routes use the table).

## Notes for the PR

- State that the change is push-based: existing databases receive it via `db:push`; destructive changes (drop or retype a column) need a manual data plan.
- Update the domain doc's data-model section; CI warns via doc-drift if the doc is untouched.
