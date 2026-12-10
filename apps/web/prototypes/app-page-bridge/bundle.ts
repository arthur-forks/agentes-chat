// PROTOTYPE, throwaway. Bundles the three React pieces. Run it from a folder where react and react-dom are
// installed, with copies of page-react.tsx, kit-react.tsx and page-kit-react.tsx beside it:
//
//   bun bundle.ts        writes react.js (a page with React inside), kit-react.js (what the platform injects)
//                        and page-kit-react.js (a page compiled against what the platform injects)
import type { BunPlugin } from "bun";

// Each bundle is wrapped in a function of its own: two plain scripts in one page share their top-level names, and a
// minified page overwrote the platform's own functions until they were.
const common = { target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"' } } as const;

// Every import an app's page may make resolves to the global the platform put in the frame.
const SHIMS: Record<string, string> = {
  react: "const R = window.__kit.React; export default R; export const { useState, useEffect, useRef, useMemo, useCallback, useReducer, useContext, createContext, Fragment, createElement } = R;",
  "react/jsx-runtime": "export const { jsx, jsxs, Fragment } = window.__kit.jsx;",
  "react-dom/client": "export const createRoot = window.__kit.createRoot;",
  "@agenteschat/app-kit": "export const { Button, Segmented, TextField, State, Skeleton, useWatch, useRoute, mount } = window.__kit.ui;",
};
const onPlatform: BunPlugin = {
  name: "on-platform",
  setup(build) {
    build.onResolve({ filter: /^(react|react\/jsx-runtime|react-dom\/client|@agenteschat\/app-kit)$/ }, (a) => ({ path: a.path, namespace: "kit" }));
    build.onLoad({ filter: /.*/, namespace: "kit" }, (a) => ({ contents: SHIMS[a.path], loader: "js" }));
  },
};

const jobs = [
  { entry: "page-react.tsx", out: "react.js", plugins: [] },
  { entry: "kit-react.tsx", out: "kit-react.js", plugins: [] },
  { entry: "page-kit-react.tsx", out: "page-kit-react.js", plugins: [onPlatform] },
];
for (const job of jobs) {
  const built = await Bun.build({ ...common, entrypoints: [`${import.meta.dir}/${job.entry}`], plugins: job.plugins });
  if (!built.success) throw new AggregateError(built.logs, `could not bundle ${job.entry}`);
  const text = await built.outputs[0].text();
  await Bun.write(`${import.meta.dir}/${job.out}`, text);
  console.log(job.out, new TextEncoder().encode(text).length);
}
