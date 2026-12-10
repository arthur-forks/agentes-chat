// PROTOTYPE, throwaway. Writes index.html, one file to open by double-click, from the pieces in this folder and the
// real frame's own policy and kit (so the prototype runs under the same rules as a live block's page).
//
//   bun apps/web/prototypes/app-page-bridge/build.ts [folder holding the three bundles]
//
// The React pieces are bundled apart, where react is installed (see bundle.ts): react.js, kit-react.js and
// page-kit-react.js.
import { BLOCK_KIT_CSS } from "../../../../packages/client/src/lib/block-kit";
import { isolatedPage, PAGE_CSP, PAGE_SANDBOX } from "../../../../packages/client/src/lib/isolated-page";

const dir = import.meta.dir;
const read = (name: string) => Bun.file(`${dir}/${name}`).text();
const bytes = (s: string) => new TextEncoder().encode(s).length;
const gzip = (s: string) => Bun.gzipSync(new TextEncoder().encode(s)).length;
const size = (s: string) => ({ bytes: bytes(s), gzip: gzip(s) });
const inline = (js: string) => `<script>${js.replace(/<\/script/gi, "<\\/script")}</script>`;

const bundles = process.argv[2];
const bundle = async (name: string) => (bundles ? await Bun.file(`${bundles}/${name}`).text() : null);
const reactJs = await bundle("react.js");
const kitReactJs = await bundle("kit-react.js");
const pageKitJs = await bundle("page-kit-react.js");
// The body tag is written out so a page that mounts on document.body finds one.
const react = reactJs ? `<body>${inline(reactJs)}` : null;
const kit = pageKitJs ? `<body>${inline(pageKitJs)}` : null;
const appKitCss = await read("app-kit.css");
const appKitJs = await read("app-kit.js");
const pages = { plain: await read("page-plain.html"), react, kit, hostile: await read("page-hostile.html") };

const build = {
  sandbox: PAGE_SANDBOX,
  csp: PAGE_CSP,
  prefix: isolatedPage(""),
  kitCss: BLOCK_KIT_CSS,
  appKitCss,
  appKitJs,
  pages,
  kitReact: kitReactJs ? inline(kitReactJs) : null,
  sizes: {
    "The live blocks' kit CSS (tokens, buttons, fields), already in every block": size(BLOCK_KIT_CSS),
    "What a whole page adds to it (CSS)": size(appKitCss),
    "The bridge's page side (JS)": size(appKitJs),
    "The inbox, written by hand": size(pages.plain),
    "The inbox, as a React page with React bundled inside": react ? size(react) : null,
    "React and the platform's components, put in the frame by the platform": kitReactJs ? size(kitReactJs) : null,
    "The inbox, as a React page on the platform's components (the app's own code only)": kit ? size(kit) : null,
  },
};

const template = await read("host.html");
const html = template.replace("__BUILD__", () => JSON.stringify(build).replace(/</g, "\\u003c"));
await Bun.write(`${dir}/index.html`, html);
console.log(`index.html ${bytes(html)} bytes`, build.sizes);
