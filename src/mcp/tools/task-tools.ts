import type { McpServer } from "@modelcontextprotocol/server";
import type { McpToolContext } from "../types";
import { registerTaskQueryTools } from "./task-query-tools";
import { registerTaskWriteTools } from "./task-write-tools";
import { registerTaskBoardTools } from "./task-board-tools";
import { registerTaskTimeTools } from "./task-time-tools";

/** Aggregates the task tool modules; team/project list+create live in their CRUD modules. */
export function registerTaskTools(server: McpServer, ctx: McpToolContext) {
  registerTaskBoardTools(server, ctx);
  registerTaskQueryTools(server, ctx);
  registerTaskWriteTools(server, ctx);
  registerTaskTimeTools(server, ctx);
}
