# Architecture decision records

One file per decision, numbered in the order accepted. Current-state behaviour lives in `docs/domains/`; ADRs record why.

| ADR                                           | Status   | Decision                                                           |
| --------------------------------------------- | -------- | ------------------------------------------------------------------ |
| [0001](0001-auth-hardening.md)                | Accepted | Session-only identity and one shared authorization rule per domain |
| [0002](0002-proxy-session-verification.md)    | Accepted | Proxy verifies sessions for APIs; handlers stay the authority      |
| [0003](0003-agent-auth-mcp-oauth.md)          | Accepted | MCP OAuth 2.1 + Agent Auth with server-enforced capability scopes  |
| [0004](0004-google-only-sign-in.md)           | Accepted | Google is the only sign-in method                                  |
| [0005](0005-account-linking-invited-users.md) | Accepted | Google sign-in may claim unverified placeholder users              |
| [0006](0006-prebuilt-mcp-ui-bundle.md)        | Accepted | Commit a prebuilt MCP UI bundle instead of compiling at runtime    |

## Template

```md
# NNNN. Title

- Status: Proposed | Accepted | Superseded by NNNN
- Date: YYYY-MM-DD

## Context

## Decision

## Consequences

## References

Issues, PRs and commits as text (for example `#99`, `c81d0d9`).
```

Add a row above when adding an ADR. Never rewrite an accepted ADR; supersede it with a new one.
