/**
 * What stands beside an app's source where an agent edits it as files (ADR 0412 §2): the types it is written against, the
 * app's own names as the last build wrote them, the Building guide, and settings by which an editor finds what the build
 * would and nothing else. All of it is only read: the source is `source/`, and nothing else comes back.
 */
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { type AuthoringFile, authoringTypes, buildingGuideFiles } from "./authoring";
import { COMPILER, checksOf } from "./build/compiler";
import type { AppDeclaration } from "./build/declaration";
import { appTypes } from "./build/types";

/** The app's source, the one part of the folder that is submitted. */
export const EDITED = "source";
/** The rest: with the editor's settings at the top, whatever is in the folder and isn't the app's. */
export const REFERENCE = "reference";

const TYPES = `${REFERENCE}/types`;
const PACKAGES = `${TYPES}/node_modules`;

const folderOf = (name: string, from: string) =>
  dirname(realpathSync(Bun.resolveSync(`${name}/package.json`, realpathSync(from))));

/** The declarations of the npm packages that the two packages' types name, as few as the compiler needs of each. */
function packageTypes(): AuthoringFile[] {
  const here = import.meta.dir;
  const [app, react, node] = ["@agenteschat/app", "@types/react", "@types/node"].map((name) =>
    folderOf(name, here),
  ) as [string, string, string];
  const packages = {
    "@types/node": node,
    "@types/react": react,
    csstype: folderOf("csstype", react),
    "undici-types": folderOf("undici-types", node),
    zod: folderOf("zod", app),
  };
  return Object.entries(packages).flatMap(([name, folder]) => {
    const { version, license } = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
    const files = (readdirSync(folder, { recursive: true }) as string[])
      .map((file) => file.replaceAll("\\", "/"))
      // Of the types for older compilers, none: the build has the newest.
      .filter((file) => /(\.d\.ts|^LICENSE(\.\w+)?)$/.test(file) && !/(^|\/)(ts\d|node_modules|src)/.test(file));
    return [
      {
        path: `${PACKAGES}/${name}/package.json`,
        text: json({ name, version, license, types: "index.d.ts" }),
      },
      ...files.sort().map((file) => ({
        ...{ path: `${PACKAGES}/${name}/${file}`, text: readFileSync(join(folder, file), "utf8") },
      })),
    ];
  });
}

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/**
 * Three projects, for an editor takes a file by the first that has it: the app's code and its page as the build checks
 * them, by what `index.ts` and `page.tsx` import, and then whatever no other file imports yet.
 */
function settings(): AuthoringFile[] {
  const own = (path: string) => `./${path}`;
  const { code, page } = checksOf({
    ...{ app: own(`${TYPES}/@agenteschat/app/index.ts`), kit: own(`${TYPES}/@agenteschat/app-kit`) },
    react: own(`${PACKAGES}/@types/react`),
  });
  const [node, codeNames, pageNames] = [
    `${PACKAGES}/@types/node/index.d.ts`,
    `${REFERENCE}/names/code.ts`,
    `${REFERENCE}/names/page.ts`,
  ];
  const projects = {
    code: { options: code, files: [node, codeNames], include: [`${EDITED}/index.ts`] },
    page: { options: page, files: [pageNames], include: [`${EDITED}/page.tsx`] },
    rest: {
      options: { ...page, lib: ["es2024", "dom", "dom.iterable"] },
      files: [node, codeNames, pageNames],
      include: [`${EDITED}/**/*.ts`, `${EDITED}/**/*.tsx`],
    },
  };
  return [
    {
      path: "tsconfig.json",
      text: json({
        files: [],
        references: Object.keys(projects).map((name) => ({ path: `./tsconfig.${name}.json` })),
      }),
    },
    ...Object.entries(projects).map(([name, { options, ...of }]) => ({
      path: `tsconfig.${name}.json`,
      text: json({ compilerOptions: { ...COMPILER, ...options }, ...of }),
    })),
  ];
}

let same: AuthoringFile[] | undefined;
/** All that stands beside a Version's source. `declaration`: what it declares, null of an app that has no Version. */
export function beside(declaration: AppDeclaration | null): AuthoringFile[] {
  same ??= [
    ...settings(),
    ...authoringTypes().map(({ path, text }) => ({ path: `${TYPES}/${path}`, text })),
    ...packageTypes(),
    ...buildingGuideFiles().map(({ path, text }) => ({ path: `${REFERENCE}/guide/${path}`, text })),
  ];
  const none = "// The app has no Version yet, so it has no names of its own.\nexport {};\n";
  const names = declaration ? appTypes(declaration) : { code: none, page: none };
  return [
    ...same,
    { path: `${REFERENCE}/names/code.ts`, text: names.code },
    { path: `${REFERENCE}/names/page.ts`, text: names.page },
  ];
}
