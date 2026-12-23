/** Versions of an app whose code is no concern: what it is built to is built once. */
import type { AppSandbox } from "@agenteschat/adapters";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { running, source } from "../../../adapters/test/app-build-contract";

const CODE = { "index.ts": running("") };

/** The source of a Version that brings `migrations`, by their names in the folder. */
export const sourceWith = (migrations: Record<string, string>) =>
  source({
    ...CODE,
    ...Object.fromEntries(Object.entries(migrations).map(([name, text]) => [`migrations/${name}`, text])),
  });

/** Its one tool is `run`, which reads. `seen` counts the builds, and `hosts` is what a Version asks to reach. */
export function builtOnce() {
  const sandbox = createFakeAppSandbox();
  const built = sandbox.build({ orgId: "org", files: source(CODE) });
  const seen: { builds: number; hosts: string[] } = { builds: 0, hosts: [] };
  const build: AppSandbox["build"] = async () => {
    seen.builds++;
    const answer = await built;
    if (!answer.ok) throw new Error(JSON.stringify(answer));
    return { ok: true, built: { ...answer.built, declaration: { ...answer.built.declaration, hosts: seen.hosts } } };
  };
  return { build, seen, close: () => sandbox.close() };
}
