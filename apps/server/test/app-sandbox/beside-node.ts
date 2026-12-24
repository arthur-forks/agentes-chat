/** The same program asked the same thing in the App sandbox and in Node (`node-service.mjs`), for a comparison of the two. */
import {
  type AppAnswer,
  type AppCall,
  type AppProgram,
  AppRefusal,
  type AppSandbox,
} from "@agenteschat/adapters/app-sandbox";

/** Nothing outside is asked, not even for a name: only the stand-in, which is where the tests are. */
const ask: AppCall["ask"] = (request) => {
  if (new URL(request.url).hostname !== "agentes")
    throw new AppRefusal({ code: "host_not_approved", retryable: false });
  return fetch(request, { redirect: "manual" });
};
const asked = (tool: string, input: unknown) =>
  ({ kind: "tool", name: tool, input, caller: { via: "agent" } }) satisfies Partial<AppCall>;

export const inSandbox = (
  sandbox: AppSandbox,
  id: string,
  program: AppProgram,
  tool: string,
  input: unknown,
  answer = ask,
) =>
  sandbox.call({
    ...asked(tool, input),
    version: { id, appId: id, orgId: id },
    program: () => program,
    ask: answer,
  });

export async function inNode(program: AppProgram, tool: string, input: unknown): Promise<AppAnswer> {
  const body = JSON.stringify({ program, request: asked(tool, input) });
  const answer = await fetch("http://node:3400/", { method: "POST", body });
  // The program didn't load there, and the text says why.
  if (!answer.ok) throw new Error(await answer.text());
  return (await answer.json()) as AppAnswer;
}
