/** The skills an app carries in its source, for its Declaration (ADR 0409 §4). */
import { APP_SKILL_CHARS, APP_SKILLS, type AppBuildProblem, type AppSourceFile } from "@agenteschat/adapters";
import { ValidationError } from "../errors";
import { parseSkillMarkdown } from "../skills";

export interface AppSkill {
  /** Its folder's: `skills/<name>/SKILL.md`. */
  name: string;
  description: string;
}

export function appSkills(files: readonly AppSourceFile[]): { skills: AppSkill[]; problems: AppBuildProblem[] } {
  const problems: AppBuildProblem[] = [];
  const skills: AppSkill[] = [];
  const names = new Set(files.flatMap(({ path }) => /^skills\/([^/]+)\//.exec(path)?.[1] ?? []));
  if (names.size > APP_SKILLS)
    problems.push({
      kind: "limit",
      limit: "skills",
      text: `The app carries ${names.size} skills. It may carry ${APP_SKILLS}.`,
    });
  for (const folder of [...names].sort()) {
    const file = `skills/${folder}/SKILL.md`;
    const refuse = (why: string) => problems.push({ kind: "declaration", file, text: `${file}: ${why}` });
    const found = files.find(({ path }) => path === file);
    if (!found) {
      refuse("a folder under skills/ is a skill, and this file, which says what it is, isn't there");
      continue;
    }
    try {
      const { name, description, body } = parseSkillMarkdown(new TextDecoder().decode(found.data));
      if (name !== folder) refuse(`its name is "${name}" and its folder's is "${folder}": they are one`);
      if (body.length > APP_SKILL_CHARS)
        problems.push({
          kind: "limit",
          limit: "skill_chars",
          file,
          text: `${file} has ${body.length} characters. It may have ${APP_SKILL_CHARS}: put the rest in files beside it.`,
        });
      skills.push({ name, description });
    } catch (error) {
      if (!(error instanceof ValidationError)) throw error;
      refuse(error.message);
    }
  }
  return { skills, problems };
}
