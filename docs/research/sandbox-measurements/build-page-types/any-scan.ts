// Finds every place in an app's source whose type is `any` although the check passes. It asks the compiler for the
// type of every expression and every parameter, through the client the `typescript` package brings.
import { API } from "./deps/node_modules/typescript/dist/api/async/api.js";
import { isExportDeclaration, isExpression, isIdentifier, isImportDeclaration, isJsxAttribute, isJsxExpression, isLiteralTypeNode, isParameterDeclaration, isVariableDeclaration, isBindingElement, isQualifiedName, isTypeQueryNode, isTypeReferenceNode } from "./deps/node_modules/typescript/dist/ast/is.js";
import { TSC } from "./lib.ts";
export type Any = { at: string; text: string };
export async function anyIn(tsconfig: string, files: string[]): Promise<{ looked: number; found: Any[] }> {
  const api = new API({ tsserverPath: TSC, cwd: tsconfig.replace(/\/[^/]*$/, "") } as never);
  try {
    const snapshot = await api.updateSnapshot({ openProjects: [tsconfig] } as never); const project = (snapshot as any).getProjects()[0];
    const found: Any[] = []; let looked = 0;
    for (const file of files) {
      const source = await project.program.getSourceFile(file); const text: string = source.text; const nodes: any[] = [];
      // a JSX attribute's value, a module's name and a name inside a type are not expressions with a type of their own
      const apart = (n: any) => isJsxExpression(n) || (n.parent && (isJsxAttribute(n.parent) || isImportDeclaration(n.parent) || isExportDeclaration(n.parent) || isQualifiedName(n.parent) || isTypeQueryNode(n.parent) || isTypeReferenceNode(n.parent) || isLiteralTypeNode(n.parent)));
      const walk = (n: any) => { if (!apart(n)) if ((isExpression(n) && !(isIdentifier(n) && n.parent && (n.parent as any).name === n)) || ((isParameterDeclaration(n) || isVariableDeclaration(n) || isBindingElement(n)) && isIdentifier((n as any).name))) nodes.push(isExpression(n) ? n : (n as any).name); n.forEachChild(walk); };
      walk(source); looked += nodes.length;
      const types = await project.checker.getTypeAtLocation(nodes);
      const spans = nodes.filter((_, i) => types[i] && types[i].flags & 1).map((n) => ({ a: n.getStart(source) as number, b: n.end as number }));
      // the smallest places only: a call on an `any` is `any` because of what it is called on
      for (const s of spans) if (!spans.some((o) => o !== s && o.a >= s.a && o.b <= s.b && o.b - o.a < s.b - s.a)) { const before = text.slice(0, s.a).split("\n"); found.push({ at: `${file.split("/w/")[1]}(${before.length},${before.at(-1)!.length + 1})`, text: text.slice(s.a, s.b).slice(0, 80) }); }
    }
    return { looked, found };
  } finally { await api.close(); }
}
if (import.meta.main) { const d = process.argv[2]!; const r = await anyIn(d + "/tc/tsconfig.json", process.argv.slice(3).map((f) => `${d}/w/${f}`)); console.log(`${r.looked} expressions looked at, ${r.found.length} are any`); for (const f of r.found) console.log(`  ${f.at}: ${f.text}`); process.exit(0); }
