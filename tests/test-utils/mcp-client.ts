import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createCalendarMcpServer } from "@/app/api/mcp/route";

export interface McpToolResult {
  content: Array<{ type: string; text: string; resource?: unknown }>;
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
}

export type McpToolCall = (
  args?: Record<string, unknown>,
) => Promise<McpToolResult>;

/**
 * Connects an MCP `Client` to a fresh calendar MCP server over an in-memory
 * transport, so tool calls go through the protocol (Zod input validation,
 * error mapping) instead of the server's private handler table.
 */
export async function connectMcpClient(
  authInfo?: Parameters<typeof createCalendarMcpServer>[0],
): Promise<{ client: Client; tools: Record<string, McpToolCall> }> {
  const server = await createCalendarMcpServer(authInfo);
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "scylla-test-client", version: "1.0.0" });
  await Promise.all([
    server.connect(serverTransport),
    client.connect(clientTransport),
  ]);

  const { tools: listed } = await client.listTools();
  const tools = Object.fromEntries(
    listed.map((tool): [string, McpToolCall] => [
      tool.name,
      async (args = {}) =>
        (await client.callTool({
          name: tool.name,
          arguments: args,
        })) as McpToolResult,
    ]),
  );
  return { client, tools };
}

/** Tool callers for a fresh server bound to `authInfo`. */
export async function mcpTools(
  authInfo?: Parameters<typeof createCalendarMcpServer>[0],
): Promise<Record<string, McpToolCall>> {
  return (await connectMcpClient(authInfo)).tools;
}
