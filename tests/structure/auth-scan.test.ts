import { describe, expect, test } from "bun:test";
import {
  findRouteHandlers,
  findTools,
  hasRouteAuth,
  hasToolScope,
} from "./auth-scan";

function routeAuth(src: string): Record<string, boolean> {
  return Object.fromEntries(
    findRouteHandlers(src).map((h) => [h.name, hasRouteAuth(h)]),
  );
}

describe("route auth scanner (self-test)", () => {
  test("flags a handler without a check, passes one with a check", () => {
    const src = `
      export async function GET(req: Request) {
        const userId = await resolveUserId(req);
        if (!userId) return new Response(null, { status: 401 });
        return Response.json({});
      }
      export async function POST(req: Request) {
        return Response.json(await req.json());
      }`;
    expect(routeAuth(src)).toEqual({ GET: true, POST: false });
  });

  test("comments and strings mentioning the function do not count", () => {
    const src = `
      export async function GET() {
        // const userId = await resolveUserId(req);
        const s = "resolveUserId(req)";
        return Response.json({ s });
      }`;
    expect(routeAuth(src)).toEqual({ GET: false });
  });

  test("follows local helpers, aliases and const exports", () => {
    const src = `
      async function respond(req: Request) {
        const session = await auth.api.getSession({ headers: req.headers });
        return Response.json(session);
      }
      const handler = (req: Request) => respond(req);
      export { handler as GET };
      export const PATCH = async (req: Request) => respond(req);
      export const DELETE = async () => Response.json({});`;
    expect(routeAuth(src)).toEqual({ GET: true, PATCH: true, DELETE: false });
  });

  test("fails closed on unresolvable exports", () => {
    const src = `export { GET } from "./other";`;
    const [h] = findRouteHandlers(src);
    expect(h.resolved).toBe(false);
    expect(hasRouteAuth(h)).toBe(false);
  });
});

describe("route auth scanner: structural holes (self-test)", () => {
  test("a check that never runs or is not awaited does not count", () => {
    const src = `
      export async function GET(req: Request) {
        if (false) { await resolveUserId(req); }
        return Response.json({});
      }
      export async function POST(req: Request) {
        const later = async () => await resolveUserId(req);
        return Response.json({});
      }
      export async function PUT(req: Request) {
        const userId = resolveUserId(req);
        return Response.json({ userId });
      }
      export async function PATCH(req: Request) {
        if (!(await resolveUserId(req))) return new Response(null, { status: 401 });
        return Response.json({});
      }`;
    expect(routeAuth(src)).toEqual({
      GET: false,
      POST: false,
      PUT: false,
      PATCH: true,
    });
  });

  test("getSession only counts on auth.api", () => {
    const src = `
      export async function GET(req: Request) {
        const s = await cache.getSession({ headers: req.headers });
        return Response.json(s);
      }
      export async function POST(req: Request) {
        const s = await auth.api.getSession({ headers: req.headers });
        return Response.json(s);
      }`;
    expect(routeAuth(src)).toEqual({ GET: false, POST: true });
  });

  test("a helper only counts when called at top level and itself checks at top level", () => {
    const src = `
      async function guarded(req: Request) {
        if (req.method === "X") await resolveUserId(req);
      }
      async function authed(req: Request) {
        await resolveUserId(req);
      }
      export async function GET(req: Request) {
        await guarded(req);
        return Response.json({});
      }
      export async function POST(req: Request) {
        if (req.method) { await authed(req); }
        return Response.json({});
      }`;
    expect(routeAuth(src)).toEqual({ GET: false, POST: false });
  });
});

describe("MCP tool scope scanner (self-test)", () => {
  test("flags a tool without a scope check, passes verifyScope / ctx.assertScope", () => {
    const src = `
      export function register(server: S, ctx: C) {
        server.registerTool("a", {}, async () => {
          const err = verifyScope(ctx, "x");
          if (err) return err;
          return ok();
        });
        server.registerTool("b", {}, async () => {
          ctx.assertScope("y");
          return ok();
        });
        server.registerTool("c", {}, async () => {
          // verifyScope(ctx, "x")
          return ok();
        });
        server.registerTool("d", {}, async () => {
          if (false) { verifyScope(ctx, "x"); }
          return ok();
        });
        server.registerTool("e", {}, async () => {
          const later = () => verifyScope(ctx, "x");
          return ok();
        });
      }`;
    expect(
      Object.fromEntries(findTools(src).map((t) => [t.name, hasToolScope(t)])),
    ).toEqual({ a: true, b: true, c: false, d: false, e: false });
  });
});
