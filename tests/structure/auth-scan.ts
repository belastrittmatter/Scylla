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
  "getSession", // auth.api.getSession
  "getAgentSession", // auth.api.getAgentSession (Agent Auth)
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
  calls: string[];
  /** false when an exported handler could not be resolved to a same-file declaration (fail closed). */
  resolved: boolean;
}

export interface ToolResult {
  name: string;
  line: number;
  calls: string[];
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

/** All callee names reachable from `node`, following same-file helpers that are called or passed as arguments. */
function collectCalls(
  node: ts.Node,
  locals: Map<string, ts.Node>,
  seen = new Set<string>(),
): Set<string> {
  const out = new Set<string>();
  const follow = (name: string) => {
    const target = locals.get(name);
    if (!target || seen.has(name)) return;
    seen.add(name);
    for (const c of collectCalls(target, locals, seen)) out.add(c);
  };
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n)) {
      const name = calleeName(n.expression);
      out.add(name);
      follow(name);
      for (const a of n.arguments) if (ts.isIdentifier(a)) follow(a.text);
    }
    ts.forEachChild(n, visit);
  };
  visit(node);
  return out;
}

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
    calls: node ? [...collectCalls(node, locals)] : [],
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
        calls: handler ? [...collectCalls(handler, locals)] : [],
      });
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

export function hasRouteAuth(h: HandlerResult): boolean {
  return (
    h.resolved && h.calls.some((c) => ROUTE_AUTH_CALLS.has(lastSegment(c)))
  );
}

export function hasToolScope(t: ToolResult): boolean {
  return t.resolved && t.calls.some((c) => MCP_SCOPE_CALLS.has(lastSegment(c)));
}
