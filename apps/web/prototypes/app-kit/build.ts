// PROTOTYPE, throwaway. Writes index.html, one file to open by double-click:
//
//   bun apps/web/prototypes/app-kit/build.ts
//
// It bundles the App kit's core (React, the product's real parts behind the kit's own, the hooks), the table apart as
// an opt-in piece, and each page against what the platform puts in the frame. It cuts the product's stylesheet down to
// the parts the core uses, inlines the font, and prints every weight against the budget.
import type { BunPlugin } from "bun";
import postcss, { type AtRule, type ChildNode, type Container, type Rule } from "../../../../node_modules/.bun/postcss@8.5.30/node_modules/postcss";
import { isolatedPage, PAGE_CSP, PAGE_SANDBOX } from "../../../../packages/client/src/lib/isolated-page";

const dir = import.meta.dir;
const ui = `${dir}/../../../../packages/ui/src`;
const read = (path: string) => Bun.file(path).text();
const bytes = (s: string) => new TextEncoder().encode(s).length;
const gzip = (s: string) => Bun.gzipSync(new TextEncoder().encode(s)).length;
const size = (s: string) => ({ bytes: bytes(s), gzip: gzip(s) });
const BUDGET = { script: 500_000, styles: 120_000 };

// ---------------------------------------------------------------------------------------------------------------
// Script
// ---------------------------------------------------------------------------------------------------------------
// Each bundle is a function of its own: two plain scripts in one page share their top-level names.
const common = { target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"' } } as const;
const kitSource = await read(`${dir}/kit.tsx`);
const kitNames = (/const kit = \{([\s\S]*?)\n\};/.exec(kitSource)?.[1] ?? "").split(/[\s,]+/).filter(Boolean);
const REACT = "useState useEffect useRef useMemo useCallback useReducer useContext useId useLayoutEffect useSyncExternalStore useTransition useDeferredValue createContext Fragment memo forwardRef Children";
const SHIMS: Record<string, string> = {
  react: `const R = window.__kit.React; export default R; export const { ${REACT.split(" ").join(", ")} } = R;`,
  "react/jsx-runtime": "export const { jsx, jsxs, Fragment } = window.__kit.jsx;",
  "@agenteschat/app-kit": `export const { ${kitNames.join(", ")} } = window.__kit.kit;`,
  "@agenteschat/app-kit/table": "export const { Table } = window.__kit.opt.table;",
  "app-kit-inner": "export const inner = window.__kit.inner;",
};
/** Every import a page may make resolves to what the platform put in the frame. It also records the opt-in pieces. */
const onPlatform = (seen: Set<string>): BunPlugin => ({
  name: "on-platform",
  setup(build) {
    build.onResolve({ filter: /^(react|react\/jsx-runtime|@agenteschat\/app-kit|@agenteschat\/app-kit\/table|app-kit-inner)$/ }, (a) => {
      seen.add(a.path);
      return { path: a.path, namespace: "kit" };
    });
    build.onResolve({ filter: /^(react-dom|react-dom\/.*)$/ }, () => {
      throw new Error("A page gets nothing of react-dom: the kit mounts the page and owns portals.");
    });
    build.onLoad({ filter: /.*/, namespace: "kit" }, (a) => ({ contents: SHIMS[a.path] ?? "", loader: "js" }));
  },
});
async function bundle(entry: string, plugins: BunPlugin[] = []) {
  const built = await Bun.build({ ...common, entrypoints: [entry], plugins, metafile: true } as Parameters<typeof Bun.build>[0]);
  if (!built.success) throw new AggregateError(built.logs, `could not bundle ${entry}`);
  const out = built.outputs.find((o) => o.kind === "entry-point") ?? built.outputs[0];
  if (!out) throw new Error(`no output for ${entry}`);
  return { js: await out.text(), meta: (built as unknown as { metafile?: { inputs: Record<string, { bytes: number }> } }).metafile };
}

const core = await bundle(`${dir}/kit.tsx`);
const tableSeen = new Set<string>();
const table = await bundle(`${dir}/table.tsx`, [onPlatform(tableSeen)]);
const PAGES = ["inbox", "parts", "records", "stuck", "pairing", "crash"] as const;
const pages: Record<string, { js: string; table: boolean }> = {};
await Bun.$`mkdir -p ${dir}/.entries`.quiet();
for (const name of PAGES) {
  // One page.tsx exporting one component: the build writes the line that hands it to the kit.
  const entry = `${dir}/.entries/${name}.tsx`;
  await Bun.write(entry, `import Page from "../pages/${name}";\n(window as any).__kit.mount(Page);\n`);
  const seen = new Set<string>();
  const built = await bundle(entry, [onPlatform(seen)]);
  pages[name] = { js: built.js, table: seen.has("@agenteschat/app-kit/table") };
}
await Bun.$`rm -rf ${dir}/.entries`.quiet();

// ---------------------------------------------------------------------------------------------------------------
// Styles: the product's one stylesheet, cut to the parts the core draws
// ---------------------------------------------------------------------------------------------------------------
const sheets = ["tokens.css", "layers.css", "pieces.css", "components.css", "widgets.css"];
const whole = (await Promise.all(sheets.map((s) => read(`${ui}/styles/${s}`)))).join("\n");
/**
 * The class names the script can put on an element: every `ac-…` word in the bundle, and every word a template builds
 * on (`ac-btn--${variant}` leaves `ac-btn--`, which keeps every class that starts so).
 */
function classesOf(js: string) {
  const exact = new Set<string>();
  const stems = new Set<string>();
  for (const m of js.matchAll(/\b(?:ac|is|wk|wg|wb|chart|md|code|mi|rq|brw|work)[-_][A-Za-z0-9_-]*/g)) (/[-_]$/.test(m[0]) ? stems : exact).add(m[0]);
  return (name: string) => exact.has(name) || [...stems].some((s) => name.startsWith(s));
}
function cut(css: string, used: (name: string) => boolean) {
  const root = postcss.parse(css);
  const dropped = { rules: 0, kept: 0 };
  const walk = (node: Container<ChildNode>) => {
    node.each((child) => {
      if (child.type === "comment") return void child.remove();
      if (child.type === "rule") {
        const rule = child as Rule;
        const inKeyframes = rule.parent?.type === "atrule" && /keyframes$/.test((rule.parent as AtRule).name);
        if (inKeyframes) return;
        // A selector stays when every class it names is one the script can write.
        const keep = rule.selectors.filter((sel) => [...sel.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].every((m) => used(m[1] as string)));
        if (!keep.length) {
          dropped.rules++;
          return void rule.remove();
        }
        dropped.kept++;
        rule.selectors = keep;
        return;
      }
      if (child.type === "atrule") {
        const at = child as AtRule;
        if (at.nodes) {
          walk(at as unknown as Container<ChildNode>);
          if (!at.nodes.length) at.remove();
        }
      }
    });
  };
  walk(root as unknown as Container<ChildNode>);
  // Keyframes nobody names any more.
  let text = root.toString();
  root.walkAtRules(/keyframes$/, (at) => {
    const named = new RegExp(`animation(-name)?\\s*:[^;}]*\\b${at.params.replace(/[^\w-]/g, "")}\\b`);
    if (!named.test(text)) at.remove();
  });
  text = root.toString();
  return { css: text, ...dropped };
}
async function minify(css: string, name: string) {
  const file = `${dir}/.${name}.css`;
  await Bun.write(file, css);
  const built = await Bun.build({ entrypoints: [file], minify: true });
  await Bun.$`rm -f ${file}`.quiet();
  if (!built.success) throw new AggregateError(built.logs, `could not minify ${name}`);
  return await (built.outputs[0] as Blob).text();
}
const cutCore = cut(whole, classesOf(core.js));
const productCss = await minify(cutCore.css, "product");
const wholeMin = await minify(whole, "whole");
const kitCss = await minify(await read(`${dir}/kit.css`), "kit");
const tableCss = await minify(await read(`${dir}/table.css`), "table");

// The frame has no network: the face is written into the styles, as live blocks do.
const fontFile = `${dir}/../../node_modules/@fontsource-variable/source-sans-3/files/source-sans-3-latin-wght-normal.woff2`;
const fontB64 = Buffer.from(await Bun.file(fontFile).arrayBuffer()).toString("base64");
const fontCss = `@font-face{font-family:"Source Sans 3 Variable";font-style:normal;font-weight:200 900;font-display:swap;src:url(data:font/woff2;base64,${fontB64}) format("woff2")}`;

// ---------------------------------------------------------------------------------------------------------------
// The one file
// ---------------------------------------------------------------------------------------------------------------
const bridgeJs = await read(`${dir}/bridge.js`);
const styles = productCss + kitCss;
const sizes = {
  "Script: React, the core's parts and hooks": { ...size(core.js), budget: BUDGET.script },
  "Script: the bridge's page side": size(bridgeJs),
  "Styles: the product's sheet cut to the core's parts, and the kit's own": { ...size(styles), budget: BUDGET.styles },
  "Styles: the font, written in (Latin)": size(fontCss),
  "Opt-in, the table: script": size(table.js),
  "Opt-in, the table: styles": size(tableCss),
  "For scale: the product's whole stylesheet, minified the same way": size(wholeMin),
  ...Object.fromEntries(PAGES.map((p) => [`A page's own code: ${p}${pages[p]?.table ? " (asks for the table)" : ""}`, size(pages[p]?.js ?? "")])),
};
const heavy = Object.entries(core.meta?.inputs ?? {})
  .sort((a, b) => b[1].bytes - a[1].bytes)
  .slice(0, 14)
  .map(([path, v]) => ({ path: path.replace(/^.*node_modules\/(\.bun\/[^/]+\/node_modules\/)?/, "").replace(/^(\.\.\/)+/, ""), bytes: v.bytes }));
const build = {
  sandbox: PAGE_SANDBOX,
  csp: PAGE_CSP,
  prefix: isolatedPage(""),
  bridgeJs,
  coreJs: core.js,
  styles: fontCss + styles,
  hostStyles: fontCss + productCss,
  table: { js: table.js, css: tableCss },
  pages,
  sizes,
  heavy,
  cut: { kept: cutCore.kept, dropped: cutCore.rules },
};
const template = await read(`${dir}/host.html`);
const html = template.replace("/*__HOST_STYLES__*/", () => build.hostStyles).replace("__BUILD__", () => JSON.stringify(build).replace(/</g, "\\u003c"));
await Bun.write(`${dir}/index.html`, html);
// What the testing prototype's story needs to write the same sealed frame inside the product's real shell: the frame's
// attribute and prefix, the bridge, the core, the styles and three pages. Read by
// `src/components/prototype-app-testing/Frame.tsx`.
const forStory = { sandbox: build.sandbox, prefix: build.prefix, bridgeJs, coreJs: core.js, styles: build.styles, pages: { inbox: pages.inbox?.js ?? "", pairing: pages.pairing?.js ?? "", crash: pages.crash?.js ?? "" } };
await Bun.write(`${dir}/../../src/components/prototype-app-testing/frame.gen.json`, `${JSON.stringify(forStory, null, 2)}\n`);
console.log(`index.html ${bytes(html).toLocaleString()} bytes`);
for (const [k, v] of Object.entries(sizes)) {
  const b = (v as { budget?: number }).budget;
  console.log(`${v.bytes.toLocaleString().padStart(9)}  ${v.gzip.toLocaleString().padStart(8)} gz  ${k}${b ? `  [budget ${b.toLocaleString()}: ${v.bytes <= b ? "under" : "OVER"} by ${Math.abs(b - v.bytes).toLocaleString()}]` : ""}`);
}
console.log(`cut: ${cutCore.kept} rules kept, ${cutCore.rules} dropped`);
console.log(heavy.map((h) => `${String(h.bytes).padStart(8)}  ${h.path}`).join("\n"));
