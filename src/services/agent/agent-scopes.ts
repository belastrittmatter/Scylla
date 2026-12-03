import { db } from "@/db";
import { agent, oauthConsent } from "@/db/schema";
import { eq, and, desc } from "drizzle-orm";
import {
  ALL_MCP_CAPABILITIES,
  type McpCapabilityDefinition,
} from "@/constants/agent-capabilities";
import { normalizeOrigin } from "@/lib/mcp-resource";

export { ALL_MCP_CAPABILITIES, type McpCapabilityDefinition };

export function resolveEffectiveScopes(scopes: string[]): string[] {
  return scopes.filter(
    (s) =>
      (s.includes(".") || s.includes(":") || s === "*") &&
      s !== "agent:customized",
  );
}

/**
 * Effective MCP scopes for an OAuth token: the token's own scopes narrowed to the
 * user's current consent, so neither down-scoped tokens nor later consent edits widen access.
 * A token with no scopes gets nothing (fail closed).
 */
export function resolveTokenScopes(
  tokenScopes: string[],
  consentScopes: string[] | undefined,
): string[] {
  if (!consentScopes) return tokenScopes;
  const consent = new Set(consentScopes);
  return tokenScopes.filter((s) => consent.has(s));
}

/** Agent Auth sessions don't expose agent.status, so read it from the row. */
export async function isAgentActive(agentId: string): Promise<boolean> {
  const [row] = await db
    .select({ status: agent.status })
    .from(agent)
    .where(eq(agent.id, agentId))
    .limit(1);
  return row?.status === "active";
}

export interface AgentScopesResult {
  scopes: string[];
  isRevoked: boolean;
  agentId?: string;
}

export async function getAgentScopesForClient(
  userId: string,
  clientId: string,
): Promise<AgentScopesResult | null> {
  const consents = await db
    .select()
    .from(oauthConsent)
    .where(
      and(eq(oauthConsent.userId, userId), eq(oauthConsent.clientId, clientId)),
    )
    .orderBy(desc(oauthConsent.updatedAt), desc(oauthConsent.createdAt))
    .limit(1);

  const consent = consents[0];
  if (!consent) {
    return {
      scopes: [],
      isRevoked: true,
    };
  }

  const effectiveScopes = resolveEffectiveScopes(consent.scopes || []);

  return {
    scopes: effectiveScopes,
    isRevoked: false,
    agentId: clientId.startsWith("agent_") ? clientId : `agent_${clientId}`,
  };
}

export function createRevokedTokenResponse(
  appUrl: string,
  description = "The access token has been revoked",
): Response {
  const origin = normalizeOrigin(appUrl) ?? appUrl.trim().replace(/\/+$/, "");
  const metadataUrl = `${origin}/.well-known/oauth-protected-resource/api/mcp`;
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      error: { code: -32000, message: description },
      id: null,
    }),
    {
      status: 401,
      headers: {
        "Content-Type": "application/json",
        "WWW-Authenticate": `Bearer error="invalid_token", error_description="${description}", resource_metadata="${metadataUrl}"`,
      },
    },
  );
}
