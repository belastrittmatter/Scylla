import { describe, expect, test } from "bun:test";
import { readFileSync } from "fs";
import { join } from "path";
import { Glob } from "bun";
import { findRouteHandlers, hasRouteAuth } from "./auth-scan";

const ROOT = join(import.meta.dir, "..", "..");

/**
 * Intentionally public handlers ("<route file>#<METHOD>" -> justification). SHRINK-ONLY:
 * every new route must authenticate. Adding an entry needs a justification and review.
 */
const PUBLIC_ROUTES: Record<string, string> = {
  "src/app/api/auth/[...all]/route.ts#GET":
    "better-auth handler: sign-in/sign-up must be anonymous; better-auth checks sessions per endpoint",
  "src/app/api/auth/[...all]/route.ts#POST":
    "better-auth handler: sign-in/sign-up must be anonymous; better-auth checks sessions per endpoint",
  "src/app/.well-known/[...all]/route.ts#GET":
    "better-auth OAuth discovery metadata (RFC 8414/9728), fetched by MCP clients before they have a token",
  "src/app/.well-known/[...all]/route.ts#POST":
    "better-auth OAuth discovery endpoints, delegated to better-auth",
  "src/app/.well-known/agent-configuration/route.ts#GET":
    "Agent Auth discovery document, fetched before authentication",
  "src/app/api/meeting-invites/[slug]/route.ts#GET":
    "guest booking link: unguessable slug, returns only toPublicInviteDetails projection",
  "src/app/api/meeting-invites/[slug]/slots/route.ts#POST":
    "guest booking link: free/busy read with the organizer's token, scoped to the invite",
  "src/app/api/meeting-invites/[slug]/book/route.ts#POST":
    "guest booking: allowedEmails restriction, schema strips organizerUserId (tests/security/issue-94)",
};

const files = [
  ...new Glob("src/app/**/route.ts").scanSync({ cwd: ROOT, dot: true }),
].sort();

describe("every API route handler authenticates (bug class #95/#99)", () => {
  test("route discovery includes dot-dirs (.well-known)", () => {
    expect(files.some((f) => f.includes(".well-known"))).toBe(true);
  });

  const seen = new Set<string>();
  for (const file of files) {
    const handlers = findRouteHandlers(readFileSync(join(ROOT, file), "utf8"));
    for (const h of handlers) {
      const key = `${file}#${h.name}`;
      seen.add(key);
      test(key, () => {
        const isPublic = key in PUBLIC_ROUTES;
        const authed = hasRouteAuth(h);
        if (!h.resolved && !isPublic) {
          throw new Error(
            `${file} exports ${h.name} in a form the scanner cannot resolve. Declare it in this file (export async function ${h.name}) so its auth check can be verified.`,
          );
        }
        if (!authed && !isPublic) {
          throw new Error(
            `${file} ${h.name} has no auth check. Add \`const userId = await resolveUserId(req)\` (from @/services/api-utils) and return 401 when it is undefined, then authorize the resource (team/owner check). If the route is intentionally public, add "${key}" to PUBLIC_ROUTES in tests/structure/route-auth.test.ts with a justification.`,
          );
        }
        if (authed && isPublic) {
          throw new Error(
            `${key} now calls an auth function. Remove it from PUBLIC_ROUTES in tests/structure/route-auth.test.ts.`,
          );
        }
      });
    }
  }

  test("PUBLIC_ROUTES has no stale entries", () => {
    const stale = Object.keys(PUBLIC_ROUTES).filter((k) => !seen.has(k));
    expect(stale).toEqual([]);
  });
});
