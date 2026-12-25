/**
 * How an app's TypeScript is checked (ADR 0403 §7): the build's own settings, for a source brings none. An editor reads the
 * same ones beside a source that an agent has as files (`../editor.ts`), so that the two find the same mistakes.
 */

export const COMPILER = {
  noEmit: true,
  strict: true,
  noUncheckedIndexedAccess: true,
  skipLibCheck: true,
  isolatedModules: true,
  resolveJsonModule: true,
  allowImportingTsExtensions: true,
  target: "es2023",
  module: "esnext",
  moduleResolution: "bundler",
  types: [],
};

/** Where the types are that the source is written against, each folder without a `/` at its end. */
export interface TypesAt {
  /** The Authoring package's `index.ts`. */
  app: string;
  /** The App kit's folder, and the one of `@types/react`. */
  kit: string;
  react: string;
}

/** What each of the two checks adds: the app's code and its page apart, each with the names of the place it runs in. */
export function checksOf({ app, kit, react }: TypesAt) {
  const paths = { "@agenteschat/app": [app], "@agenteschat/app-kit": [`${kit}/index.d.ts`] };
  return {
    code: { lib: ["es2024", "webworker"], paths },
    page: {
      lib: ["es2023", "dom", "dom.iterable"],
      jsx: "react-jsx",
      paths: {
        ...paths,
        "@agenteschat/app-kit/*": [`${kit}/*.d.ts`],
        react: [`${react}/index.d.ts`],
        "react/*": [`${react}/*.d.ts`],
      },
    },
  };
}
