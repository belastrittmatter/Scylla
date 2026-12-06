import { createHash } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/server";
import {
  findIdempotentResult,
  saveIdempotentResult,
} from "@/services/agent/mcp-idempotency";
import type { McpToolContext } from "../types";
import { formatToolError } from "./auth-helpers";

/** Create tools that accept `idempotencyKey`, with the scope a replay still requires. */
export const IDEMPOTENT_TOOL_SCOPES: Readonly<Record<string, string>> = {
  book_meeting: "calendar.events",
  create_shareable_booking_link: "calendar.events",
  create_task: "tasks.write",
  add_task_comment: "tasks.write",
  create_project: "projects.manage",
  create_team: "teams.manage",
};

type Handler = (...args: unknown[]) => unknown;
type Register = (name: string, config: unknown, handler: Handler) => unknown;

/**
 * Wraps every tool registered on `server`: a throw becomes a `formatToolError` result
 * (no raw DB or API text reaches the model), and a create tool called again with the
 * same `idempotencyKey` returns its first successful result instead of a duplicate.
 */
export function guardToolRegistration(server: McpServer, ctx: McpToolContext) {
  const register = server.registerTool.bind(server) as unknown as Register;
  const guarded: Register = (name, config, handler) =>
    register(name, config, async (...args: unknown[]) => {
      try {
        return await runIdempotent(ctx, name, args[0], () => handler(...args));
      } catch (err) {
        return formatToolError(err);
      }
    });
  server.registerTool = guarded as unknown as McpServer["registerTool"];
}

// Errors and create_task's "pick a project" prompt create nothing, so a retry must run again.
function createdSomething(result: unknown): boolean {
  if (typeof result !== "object" || result === null) return false;
  if ("isError" in result && result.isError === true) return false;
  return !/requiresProjectSelection\\"\s*:\s*true/.test(JSON.stringify(result));
}

async function runIdempotent(
  ctx: McpToolContext,
  toolName: string,
  input: unknown,
  run: () => unknown,
): Promise<unknown> {
  const scope = IDEMPOTENT_TOOL_SCOPES[toolName];
  if (!scope || !ctx.userId || typeof input !== "object" || input === null) {
    return run();
  }
  const { idempotencyKey: key, ...rest } = input as Record<string, unknown>;
  if (typeof key !== "string" || !key) return run();

  const argsHash = createHash("sha256")
    .update(JSON.stringify(rest))
    .digest("hex");
  const ref = { userId: ctx.userId, toolName, key };
  const prior = await findIdempotentResult(ref);
  if (prior) {
    // A replay must not outlive the scope that allowed the original call.
    ctx.assertScope(scope);
    if (prior.argsHash !== argsHash) {
      throw new Error(
        `idempotencyKey '${key}' was already used for a different ${toolName} call. Use a new key for a new request.`,
      );
    }
    return prior.result;
  }
  // shortcut: two concurrent first calls with one key can both run; reserve the key first if agents retry in parallel.
  const result = await run();
  if (createdSomething(result)) {
    // The side effect already happened: a failed save must not turn it into an error.
    await saveIdempotentResult({ ...ref, argsHash, result }).catch(
      (err: unknown) =>
        console.error(
          `[MCP] Could not store ${toolName} idempotency key:`,
          err,
        ),
    );
  }
  return result;
}
