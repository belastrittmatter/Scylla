// Layer boundaries (issue #115), enforced by @typescript-eslint/no-restricted-imports.
// See docs/guardrails.md. `import type` is always allowed (allowTypeImports).
// src/mcp/context.ts is the MCP composition root (infrastructure) and is deliberately not in
// the "server" layer; src/lib/** and src/utils/** are not covered either.

/** @type {Record<"client" | "server", { files: string[]; forbiddenRuntime: string[]; message: string }>} */
export const LAYERS = {
  client: {
    files: ["src/components/**/*.{ts,tsx}", "src/hooks/**/*.{ts,tsx}"],
    forbiddenRuntime: ["@/db", "@/services"],
    message:
      "Client code (components/hooks) must not import db or services at runtime. Use `import type` for types; move pure runtime values (schemas, constants, helpers) to src/lib/domain/* and import them from there; fetch data via @/lib/api-client or a server action in @/actions. See docs/guardrails.md.",
  },
  server: {
    files: [
      "src/app/**/route.ts",
      "src/app/api/**/*.{ts,tsx}",
      "src/actions/**/*.{ts,tsx}",
      "src/mcp/tools/**/*.{ts,tsx}",
    ],
    forbiddenRuntime: ["@/db", "drizzle-orm"],
    message:
      "Routes, server actions and MCP tools must not query the database directly. Add or reuse a function in src/services/<domain>/ and call it; `import type` from @/db/schema is fine. See docs/guardrails.md.",
  },
};

/** Exact-path bans for client code (types too): server-only modules. */
export const CLIENT_BANNED_PATHS = [
  {
    name: "@/lib/auth",
    message:
      "@/lib/auth is the server better-auth instance. In client code use @/lib/auth-client. See docs/guardrails.md.",
  },
  {
    name: "@/lib/team-pages",
    message:
      "@/lib/team-pages queries the database (server only). Pass data from a server component or use @/lib/api-client.",
  },
];

/**
 * SHRINK-ONLY: existing offenders, tracked debt. The layer rule is relaxed for these files only.
 * tests/structure/layer-allowlist.test.ts fails when an entry no longer violates (remove it).
 * Never add entries: add a service function instead.
 * @type {Record<string, { layer: "client" | "server"; reason: string }>}
 */
export const LAYER_ALLOWLIST = {
  // client -> services runtime values: move to src/lib/domain/* (Phase D)
  "src/components/tasks/task-selectors.ts": {
    layer: "client",
    reason: "canMutateTasks runtime import",
  },
  "src/components/teams/team-roles.ts": {
    layer: "client",
    reason: "TeamRoleSchema runtime import",
  },
  "src/components/teams/use-team-members.ts": {
    layer: "client",
    reason: "ROLE_PRIORITY runtime import",
  },
  // server -> db: small, refactor to services (getGoogleAccount etc.)
  "src/app/api/users/search/route.ts": {
    layer: "server",
    reason: "Google account lookup",
  },
  "src/app/api/rooms/route.ts": {
    layer: "server",
    reason: "Google account lookup",
  },
  "src/app/api/rooms/sync/route.ts": {
    layer: "server",
    reason: "admin role lookup",
  },
  "src/app/api/slots/find/route.ts": {
    layer: "server",
    reason: "Google account lookup",
  },
  "src/app/api/event-types/route.ts": {
    layer: "server",
    reason: "event type + teammate queries",
  },
  "src/app/api/bookings/route.ts": {
    layer: "server",
    reason: "project/event type lookup",
  },
  "src/actions/booking-actions.ts": {
    layer: "server",
    reason: "Google account lookup",
  },
  "src/mcp/tools/auth-helpers.ts": {
    layer: "server",
    reason: "user lookup in resolveUserId",
  },
  "src/mcp/tools/rooms-tools.ts": {
    layer: "server",
    reason: "room catalog select",
  },
  "src/mcp/tools/booking-tools.ts": {
    layer: "server",
    reason: "booking mirror insert/update",
  },
  // server -> db: large, fixed during the Phase D splits
  "src/app/api/calendar/route.ts": {
    layer: "server",
    reason: "large; split into services/calendar",
  },
  "src/app/api/calendar/busy/busy-query-handler.ts": {
    layer: "server",
    reason: "move to services/calendar",
  },
  "src/mcp/tools/schedule-tools.ts": {
    layer: "server",
    reason: "large; booking range queries",
  },
  "src/mcp/tools/task-tools.ts": {
    layer: "server",
    reason: "large; session stats + user lookups",
  },
};
