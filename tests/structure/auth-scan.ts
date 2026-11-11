/**
 * Static authorization scanner (issue #115, bug class #95/#99).
 * Pure functions over source text, using the TypeScript parser (no type checker):
 * comments and strings never count, and checks are attributed per handler.
 */
import ts from "typescript";

export const HTTP_METHODS = new Set([
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
]);

/** Identity checks accepted in a route handler (matched on the last name segment). */
export const ROUTE_AUTH_CALLS = new Set([
  "resolveUserId", // @/services/api-utils
  "resolveActionUserId", // @/actions/auth-helper
  "getSession", // only as auth.api.getSession
  "getAgentSession", // only as auth.api.getAgentSession (Agent Auth)
  "requireMcpAuth", // @better-auth/mcp
]);

/** Scope checks accepted in an MCP tool handler (matched on the last name segment). */
export const MCP_SCOPE_CALLS = new Set([
  "verifyScope",
  "assertScope",
  "enforceToolScope",
]);

export interface HandlerResult {
  name: string;
  authed: boolean;
  /** false when an exported handler could not be resolved to a same-file declaration (fail closed). */
  resolved: boolean;
}

export interface ToolResult {
  name: string;
  line: number;
  scoped: boolean;
  resolved: boolean;
}

function calleeName(e: ts.Expression): string {
  if (ts.isIdentifier(e)) return e.text;
  if (ts.isPropertyAccessExpression(e)) {
    const left = calleeName(e.expression);
    return left ? `${left}.${e.name.text}` : e.name.text;
  }
  if (ts.isCallExpression(e)) return `${calleeName(e.expression)}()`;
  if (
    ts.isParenthesizedExpression(e) ||
    ts.isAsExpression(e) ||
    ts.isNonNullExpression(e) ||
    ts.isTypeAssertionExpression(e)
  ) {
    return calleeName(e.expression);
  }
  return "";
}

export function lastSegment(name: string): string {
  return name.replace(/\(\)/g, "").split(".").pop() ?? "";
}

function parse(source: string): ts.SourceFile {
  return ts.createSourceFile("scan.ts", source, ts.ScriptTarget.Latest, true);
}

function isExported(n: ts.Node): boolean {
  return (
    ts.canHaveModifiers(n) &&
    (ts.getModifiers(n)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ??
      false)
  );
}

/** Top-level function declarations and const initialisers, by name. */
function localDeclarations(sf: ts.SourceFile): Map<string, ts.Node> {
  const out = new Map<string, ts.Node>();
  for (const st of sf.statements) {
    if (ts.isFunctionDeclaration(st) && st.name) out.set(st.name.text, st);
    if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && d.initializer)
          out.set(d.name.text, d.initializer);
      }
    }
  }
  return out;
}

type Accept = (call: ts.CallExpression, awaited: boolean) => boolean;

function unwrap(e: ts.Expression): { expr: ts.Expression; awaited: boolean } {
  let awaited = false;
  for (;;) {
    if (
      ts.isParenthesizedExpression(e) ||
      ts.isNonNullExpression(e) ||
      ts.isAsExpression(e)
    )
      e = e.expression;
    else if (ts.isAwaitExpression(e)) {
      awaited = true;
      e = e.expression;
    } else if (
      ts.isBinaryExpression(e) &&
      e.operatorToken.kind === ts.SyntaxKind.EqualsToken
    ) {
      e = e.right; // `session = await auth.api.getSession(...)`
    } else return { expr: e, awaited };
  }
}

function isAsync(fn: ts.Node): boolean {
  return (
    ts.canHaveModifiers(fn) &&
    (ts.getModifiers(fn)?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword) ??
      false)
  );
}

/**
 * Expressions in statement position of a function's top-level body: expression
 * statements, variable initialisers, `if (!x())` guards and `return x()`. Statements of a
 * top-level `try` block count as top level. Nested blocks, branches and closures do not.
 */
function topLevelExpressions(fn: ts.Node): ts.Expression[] {
  if (!ts.isFunctionLike(fn)) return [];
  const body = (fn as ts.FunctionLikeDeclarationBase).body;
  if (!body) return [];
  if (!ts.isBlock(body)) return [body];
  const out: ts.Expression[] = [];
  const walk = (stmts: ts.NodeArray<ts.Statement>) => {
    for (const st of stmts) {
      if (ts.isExpressionStatement(st)) out.push(st.expression);
      else if (ts.isVariableStatement(st)) {
        for (const d of st.declarationList.declarations)
          if (d.initializer) out.push(d.initializer);
      } else if (ts.isIfStatement(st)) {
        let c = st.expression;
        while (ts.isParenthesizedExpression(c)) c = c.expression;
        if (
          ts.isPrefixUnaryExpression(c) &&
          c.operator === ts.SyntaxKind.ExclamationToken
        )
          out.push(c.operand);
      } else if (ts.isReturnStatement(st) && st.expression)
        out.push(st.expression);
      else if (ts.isTryStatement(st)) walk(st.tryBlock.statements);
    }
  };
  walk(body.statements);
  return out;
}

/**
 * True when `fn` makes an accepted check in statement position of its top-level body,
 * awaited when `fn` is async, or calls (top-level) a same-file helper that does.
 * Structural, not flow analysis: see docs/guardrails.md.
 */
function checksAtTopLevel(
  fn: ts.Node | undefined,
  locals: Map<string, ts.Node>,
  accept: Accept,
  seen = new Set<ts.Node>(),
): boolean {
  if (!fn) return false;
  if (ts.isIdentifier(fn))
    return checksAtTopLevel(locals.get(fn.text), locals, accept, seen);
  if (seen.has(fn)) return false;
  seen.add(fn);
  const needAwait = isAsync(fn);
  for (const raw of topLevelExpressions(fn)) {
    const { expr, awaited } = unwrap(raw);
    if (!ts.isCallExpression(expr)) continue;
    if (accept(expr, awaited || !needAwait)) return true;
    if (ts.isIdentifier(expr.expression)) {
      const helper = locals.get(expr.expression.text);
      // A local bound to a checking wrapper, e.g. `const h = requireMcpAuth(auth, fn)`.
      if (helper && ts.isCallExpression(helper) && accept(helper, true))
        return true;
      if (helper && checksAtTopLevel(helper, locals, accept, seen)) return true;
    }
  }
  return false;
}

/** Route checks: `auth.api.*` session calls by full receiver, the rest by name; must be awaited. */
const acceptRouteAuth: Accept = (call, awaited) => {
  const name = calleeName(call.expression);
  const ok =
    name === "auth.api.getSession" ||
    name === "auth.api.getAgentSession" ||
    (!["getSession", "getAgentSession"].includes(lastSegment(name)) &&
      ROUTE_AUTH_CALLS.has(lastSegment(name)));
  return ok && awaited;
};

const acceptToolScope: Accept = (call) =>
  MCP_SCOPE_CALLS.has(lastSegment(calleeName(call.expression)));

export function findRouteHandlers(source: string): HandlerResult[] {
  const sf = parse(source);
  const locals = localDeclarations(sf);
  const found: { name: string; node: ts.Node | undefined }[] = [];
  for (const st of sf.statements) {
    if (
      isExported(st) &&
      ts.isFunctionDeclaration(st) &&
      st.name &&
      HTTP_METHODS.has(st.name.text)
    ) {
      found.push({ name: st.name.text, node: st });
    }
    if (isExported(st) && ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && HTTP_METHODS.has(d.name.text))
          found.push({ name: d.name.text, node: d.initializer });
        if (ts.isObjectBindingPattern(d.name)) {
          for (const el of d.name.elements) {
            if (ts.isIdentifier(el.name) && HTTP_METHODS.has(el.name.text))
              found.push({ name: el.name.text, node: d.initializer });
          }
        }
      }
    }
    if (
      ts.isExportDeclaration(st) &&
      !st.moduleSpecifier &&
      st.exportClause &&
      ts.isNamedExports(st.exportClause)
    ) {
      for (const el of st.exportClause.elements) {
        if (!HTTP_METHODS.has(el.name.text)) continue;
        const local = (el.propertyName ?? el.name).text;
        found.push({ name: el.name.text, node: locals.get(local) });
      }
    }
    if (
      ts.isExportDeclaration(st) &&
      st.moduleSpecifier &&
      st.exportClause &&
      ts.isNamedExports(st.exportClause)
    ) {
      // Re-exported from another module: cannot verify here, fail closed.
      for (const el of st.exportClause.elements) {
        if (HTTP_METHODS.has(el.name.text))
          found.push({ name: el.name.text, node: undefined });
      }
    }
  }
  return found.map(({ name, node }) => ({
    name,
    resolved: node !== undefined,
    authed: checksAtTopLevel(node, locals, acceptRouteAuth),
  }));
}

export function findTools(source: string): ToolResult[] {
  const sf = parse(source);
  const locals = localDeclarations(sf);
  const out: ToolResult[] = [];
  const visit = (n: ts.Node) => {
    if (
      ts.isCallExpression(n) &&
      ts.isPropertyAccessExpression(n.expression) &&
      n.expression.name.text === "registerTool"
    ) {
      const nameArg = n.arguments[0];
      const name =
        nameArg && ts.isStringLiteralLike(nameArg)
          ? nameArg.text
          : "<non-literal name>";
      let handler: ts.Node | undefined = n.arguments[n.arguments.length - 1];
      if (handler && ts.isIdentifier(handler))
        handler = locals.get(handler.text);
      out.push({
        name,
        line: sf.getLineAndCharacterOfPosition(n.getStart()).line + 1,
        resolved: handler !== undefined && n.arguments.length >= 2,
        scoped: checksAtTopLevel(handler, locals, acceptToolScope),
      });
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

export function hasRouteAuth(h: HandlerResult): boolean {
  return h.resolved && h.authed;
}

export function hasToolScope(t: ToolResult): boolean {
  return t.resolved && t.scoped;
}
