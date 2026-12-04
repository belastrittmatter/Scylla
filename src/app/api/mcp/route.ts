import { auth } from "@/lib/auth";
import { requireMcpAuth } from "@better-auth/mcp";
import {
  createMcpHandler,
  McpServer,
  type AuthInfo,
} from "@modelcontextprotocol/server";
import { registerAllMcpTools } from "@/mcp/tools";
import { registerAllMcpPrompts } from "@/mcp/prompts";
import { createMcpToolContext } from "@/mcp/context";
import { MCP_SERVER_INSTRUCTIONS } from "@/mcp/instructions";
import {
  getAgentScopesForClient,
  createRevokedTokenResponse,
  isAgentActive,
  resolveTokenScopes,
} from "@/services/agent";
import type { CalendarMcpAuthInfo } from "@/mcp/types";
import { getAuthBaseUrl, getMcpResourceUrl } from "@/lib/mcp-resource";

export type { CalendarMcpAuthInfo };

const appUrl = getAuthBaseUrl();
const resource = getMcpResourceUrl();

/**
 * Creates and registers tools on the MCP server instance.
 */
export async function createCalendarMcpServer(authInfo?: CalendarMcpAuthInfo) {
  const server = new McpServer(
    {
      name: "mcp-calendar-room-scheduler",
      version: "1.0.0",
    },
    {
      instructions: MCP_SERVER_INSTRUCTIONS,
    },
  );

  const rawScopes =
    authInfo?.scopes ??
    authInfo?.scope ??
    (authInfo !== undefined ? [] : undefined);
  const toolCtx = createMcpToolContext(
    authInfo?.userId ?? authInfo?.sub,
    rawScopes,
    authInfo?.agentId,
  );
  registerAllMcpTools(server, toolCtx);
  registerAllMcpPrompts(server);

  return server;
}

export const mcpServerHandler = createMcpHandler(
  async (ctx) =>
    createCalendarMcpServer(ctx.authInfo as CalendarMcpAuthInfo | undefined),
  { legacy: "stateless" },
);

type McpAccessTokenClaims = Parameters<Parameters<typeof requireMcpAuth>[1]>[1];

/**
 * Maps verified OAuth access-token claims to tool auth. Fails closed: a token must name both
 * its user and its client, so revocation and consent narrowing always run.
 */
export async function authorizeMcpOAuthClaims(
  request: Request,
  claims: McpAccessTokenClaims,
): Promise<Response> {
  const rawClaims = claims as Record<string, unknown>;
  const userId = (claims.sub || rawClaims.userId) as string | undefined;
  const clientId = (rawClaims.azp ||
    rawClaims.clientId ||
    rawClaims.client_id) as string | undefined;

  if (!userId || !clientId) {
    return createRevokedTokenResponse(
      appUrl,
      "The access token has no user or client",
    );
  }

  const agentCheck = await getAgentScopesForClient(userId, clientId);
  if (!agentCheck || agentCheck.isRevoked) {
    return createRevokedTokenResponse(appUrl);
  }
  const agentScopes = agentCheck.scopes;
  const agentId = agentCheck.agentId;

  const tokenScopes: string[] = Array.isArray(claims.scopes)
    ? (claims.scopes as string[])
    : typeof rawClaims.scope === "string"
      ? rawClaims.scope.split(/[\s,]+/).filter(Boolean)
      : [];

  const resolvedScopes = resolveTokenScopes(tokenScopes, agentScopes);

  const authInfo: CalendarMcpAuthInfo = {
    sub: userId,
    userId,
    agentId,
    scopes: resolvedScopes,
  };

  return mcpServerHandler.fetch(request, {
    authInfo: authInfo as unknown as AuthInfo,
  });
}

const mcpAuthHandler = requireMcpAuth(auth, authorizeMcpOAuthClaims, {
  resource,
});

const handler = async (request: Request) => {
  // 1. Dual authentication: check Agent Auth protocol first if authorization header present
  const authHeader = request.headers.get("authorization");
  if (authHeader) {
    try {
      const getAgentSessionFn = (
        auth.api as unknown as {
          getAgentSession?: (opts: { headers: Headers }) => Promise<unknown>;
        }
      ).getAgentSession;

      const agentSession = getAgentSessionFn
        ? await getAgentSessionFn({ headers: request.headers })
        : null;

      if (agentSession) {
        const sessionObj = agentSession as {
          userId?: string | null;
          agentId?: string;
          agent?: {
            id?: string;
            capabilityGrants?: { capability: string; status?: string }[];
          };
          user?: { id?: string };
        };

        const agentId = sessionObj.agentId || sessionObj.agent?.id;
        // Fail closed: anything but an active agent row (revoked, suspended, missing) is rejected.
        if (!agentId || !(await isAgentActive(agentId))) {
          return createRevokedTokenResponse(appUrl);
        }

        const grants = sessionObj.agent?.capabilityGrants || [];
        const activeGrants = grants
          .filter((g) => !g.status || g.status === "active")
          .map((g) => g.capability);

        const userId = sessionObj.userId || sessionObj.user?.id;
        // Fail closed: tools act on a user's data, so an agent with no user never gets a fake identity.
        if (!userId) {
          return createRevokedTokenResponse(
            appUrl,
            "The agent session has no user",
          );
        }

        const authInfo: CalendarMcpAuthInfo = {
          sub: userId,
          userId,
          agentId,
          scopes: activeGrants,
        };

        return await mcpServerHandler.fetch(request, {
          authInfo: authInfo as unknown as AuthInfo,
        });
      }
    } catch (err) {
      console.warn("[MCP] Agent Auth session check failed:", err);
    }
  }

  // 2. Fall back to standard MCP OAuth 2.1 authentication
  return mcpAuthHandler(request);
};

export { handler as GET, handler as POST };
