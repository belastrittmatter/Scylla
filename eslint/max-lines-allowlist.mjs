// File-size guardrail (issue #115). See docs/guardrails.md.
// Default: warn > MAX_LINES_WARN, error > MAX_LINES_ERROR (all lines counted, like `wc -l`).
// MAX_LINES_ALLOWLIST is SHRINK-ONLY tracked debt: each cap equals the file's current size.
// tests/structure/max-lines-allowlist.test.ts fails when an entry is stale (file gone or <= 600)
// or when a file shrank without lowering its cap. Never add entries or raise caps: split the file.

export const MAX_LINES_WARN = 300;
export const MAX_LINES_ERROR = 600;

// Vendored registry code (reui, shadcn): max-lines is off. Tracked as a separate follow-up.
export const MAX_LINES_VENDORED = [
  "src/components/reui/**",
  "src/components/ui/**",
];

/** @type {Record<string, { max: number; reason: string }>} */
export const MAX_LINES_ALLOWLIST = {
  "src/services/google-calendar.ts": {
    max: 1584,
    reason: "Phase D: split by calendar concern",
  },
  "src/db/schema.ts": { max: 1186, reason: "Phase D: split schema by domain" },
  "src/mcp/tools/task-tools.ts": {
    max: 1064,
    reason: "Phase D: split task tools",
  },
  "src/app/api/calendar/route.ts": {
    max: 769,
    reason: "move logic to services/calendar",
  },
  "src/components/auth/additional-field.tsx": {
    max: 692,
    reason: "@better-auth-ui registry-derived",
  },
  "src/mcp/tools/schedule-tools.ts": {
    max: 655,
    reason: "extract booking queries to services",
  },
  "src/components/calendar/calendar-dashboard.tsx": {
    max: 620,
    reason: "extract hooks/sections",
  },
  "src/components/calendar/calendar-add-dialog.tsx": {
    max: 614,
    reason: "extract form sections",
  },
  "tests/api/mcp-tools.test.ts": { max: 1063, reason: "split per tool module" },
  "tests/security/issue-95-series-isolation.test.ts": {
    max: 821,
    reason: "split per scenario",
  },
  "tests/api/routes.test.ts": { max: 679, reason: "split per route" },
  "tests/security/issue-94-meeting-invites.test.ts": {
    max: 601,
    reason: "split per endpoint",
  },
};
