/**
 * What whoever writes an app reads besides its source: the types its code is written against and the Building guide, as
 * the two MIT packages of this server's own image hold them (ADR 0409 §5, ADR 0412 §2).
 */
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";

export interface AuthoringFile {
  path: string;
  text: string;
}

const folderOf = (name: string) => dirname(realpathSync(Bun.resolveSync(`${name}/package.json`, import.meta.dir)));

let types: AuthoringFile[] | undefined;
/** The types of the Authoring package and of the App kit, each file under the name of its package. */
export function authoringTypes(): AuthoringFile[] {
  if (types) return types;
  const [app, kit] = [folderOf("@agenteschat/app"), folderOf("@agenteschat/app-kit")];
  const kitFiles = readdirSync(kit).filter((file) => file.endsWith(".d.ts"));
  types = [
    ...["index.ts", "runtime.d.ts", "types.ts"].map((file) => ({ at: join(app, "src", file), path: `app/${file}` })),
    ...kitFiles.sort().map((file) => ({ at: join(kit, file), path: `app-kit/${file}` })),
  ].map(({ at, path }) => ({ path: `@agenteschat/${path}`, text: readFileSync(at, "utf8") }));
  return types;
}

let guide: AuthoringFile[] | undefined;
/** The Building guide: `SKILL.md`, its body, and a file for each topic. A new topic is a new file there. */
export function buildingGuideFiles(): AuthoringFile[] {
  if (guide) return guide;
  const at = join(folderOf("@agenteschat/app"), "skills");
  const files = readdirSync(at).filter((file) => file.endsWith(".md"));
  guide = files.sort().map((path) => ({ path, text: readFileSync(join(at, path), "utf8") }));
  return guide;
}
