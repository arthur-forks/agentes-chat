/** The page of an app of `docs/examples`, built as a build of an app does it: its folder is given React and the kit. */
import type { ComponentType } from "react";

export async function examplePage(app: string): Promise<ComponentType> {
  const page = await Bun.build({
    entrypoints: [new URL(`../../../docs/examples/${app}/page.tsx`, import.meta.url).pathname],
    plugins: [
      {
        name: "what an app's page is given",
        setup(build) {
          const KIT = {
            "@agenteschat/app-kit": "../src",
            "@agenteschat/app-kit/files": "../src/pieces/files.tsx",
            "@agenteschat/app-kit/table": "../src/pieces/table.tsx",
            "@agenteschat/app-kit/things": "../src/pieces/things.tsx",
          };
          build.onResolve({ filter: /^(react(\/.+)?|@agenteschat\/app-kit(\/\w+)?)$/ }, ({ path }) => ({
            path: Bun.resolveSync(KIT[path as keyof typeof KIT] ?? path, import.meta.dir),
            external: true,
          }));
        },
      },
    ],
  });
  const script = URL.createObjectURL(new Blob([(await page.outputs[0]?.text()) ?? ""], { type: "text/javascript" }));
  return ((await import(script)) as { default: ComponentType }).default;
}
