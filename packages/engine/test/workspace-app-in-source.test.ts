/**
 * What an app's code failed on is told by the file and the line its builder wrote (ADR 0412 §7), wherever it is read: also on
 * the real App sandbox (`scripts/app-sandbox-test.sh trying 2g`).
 */
import { afterAll, afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { schema } from "@agenteschat/db";
import {
  appExecution,
  appExecutionStep,
  appExecutionSteps,
  appListenerEndings,
  appListenerLog,
  appTestRun,
  appTestRuns,
  callFromPage,
  forgetAppCalls,
  inSourceOf,
  makeVersionLive,
  openTestPage,
  reportPageError,
} from "../src/index";
import { DAY, executionsSandbox } from "./executions-app";
import { code, everything, type TestedApp, testedApp } from "./tested-app";

setDefaultTimeout(60_000);
const BREAKS = code("return (globalThis as Any).deep()");
const DEEP = `// Notes of whoever wrote it.
export function deep(): never {
  const words = ["it", "broke"];
  throw new TypeError(words.join(" "));
}
Object.assign(globalThis, { deep });
`;
/** The line and the column of `throw`, as an editor counts them. */
const THERE = "lib/deep.ts:4:";
const PAGE = `const kept: { name: string }[] = [];
export default function Page() {
  const [first] = kept;
  if (!first) {
    throw new RangeError("nothing to draw");
  }
  return <p>{first.name}</p>;
}
`;

const sandbox = executionsSandbox();
afterAll(() => sandbox.close());
let t: TestedApp;
beforeEach(async () => {
  t = await testedApp(sandbox);
}, 60_000);
afterEach(() => t.close());

/** All that the app has, and code of its own that throws in another file, a Listener of its among it. */
const source = () =>
  everything()
    .replace('console.log("up");', 'console.log("up"); deep();')
    .replace("type Any = any;", 'import { deep } from "./lib/deep";\ntype Any = any;');
const next = () => t.next(source(), { "lib/deep.ts": DEEP, "page.tsx": PAGE });

/** No reader of the app sees a place of what was built of it, nor the id that names it there. */
const places = (read: unknown) => {
  const text = JSON.stringify(read);
  expect(text).toContain(THERE);
  expect(text).not.toMatch(/(app|page|runtime)\.js:\d|builtAs/);
};
const asking = () => ({ ...t.l.asking });
const named = <T>(page: T) => inSourceOf(t.deps, t.f.org.id, page);

test("a tool, a schedule, a webhook and a message that throw name the line, to the agent that tries them", async () => {
  await next();
  places((await t.act(BREAKS)).content);
  const call = { method: "POST", body: BREAKS };
  places((await t.test({ run: "webhook", name: "hook", call })).content);
  places((await t.test({ run: "message", name: "desk", message: { text: BREAKS } })).content);
});

test("a Step does too, to the agent and to a person, with what a try before logged", async () => {
  await next();
  const started = await t.test({ run: "tool", name: "start", input: { name: "steps", input: BREAKS } });
  const id = /"id":"([^"]+)"/.exec(started.content)?.[1] as string;
  await t.l.settle();
  await t.l.executions.settled();
  places((await t.test({ name: id })).content);
  const { deps } = t;
  places(await named(await appExecution(deps, asking(), id)));
  const { steps } = await appExecutionSteps(deps, asking(), id, {});
  const page = await named(await appExecutionStep(deps, asking(), { execution: id, step: steps[0]?.id as string }));
  places(page.failure);
  places(page.calls[0]?.log);
});

test("so does the Test run's own page", async () => {
  await next();
  await t.act(BREAKS);
  const { runs } = await appTestRuns(t.f.db, asking(), { version: 2 });
  places(await named(await appTestRun(t.f.db, asking(), runs[0]?.id as string)));
});

test("a page's error names the line of the page, to whoever reads the app", async () => {
  const { number: version } = await next();
  const { page, app } = await openTestPage(t.deps, asking(), { version });
  const lines = (page?.script ?? "").split("\n");
  const line = lines.findIndex((one) => one.includes("nothing to draw"));
  const column = (lines[line] ?? "").indexOf("RangeError");
  const stack = `RangeError: nothing to draw\n    at / (page.js:${line + 1}:${column + 1})\n    at x (kit.js:1:2)`;
  await reportPageError(
    t.deps,
    { ...asking(), app: app.id },
    {
      ...{ version, kind: "draw", message: "nothing to draw", route: "/", stack },
    },
  );
  const { tool, ctx } = await t.tool("read_app");
  const { content } = (await tool.execute({ app: "long-work" }, ctx)) as { content: string };
  expect(content).toMatch(/nothing to draw\n {4}at \/ \(page\.tsx:5:\d+\)\n {4}at x \(kit\.js:1:2\)/);
});

test("a Listener's log and how it ended do, to the agent and to whoever looks after the app", async () => {
  const version = await next();
  await t.test({ run: "listener", name: "line", act: "start" });
  await t.l.tick();
  await t.l.until(async () => (await t.test()).content.includes("it broke"));
  places((await t.test()).content);
  await makeVersionLive(t.deps, asking(), { version: version.number, live: 1 });
  const live = async () => (await t.l.rows()).find(({ appId }) => appId === t.l.app.id);
  const of = async () => ({ ...asking(), listener: (await live())?.id as string });
  await t.l.until(async () => {
    await t.l.after(1000);
    return (await appListenerEndings(t.f.db, await of())).endings.some(({ failure }) => failure);
  });
  places(await named(await appListenerEndings(t.f.db, await of())));
  places(await named(await appListenerLog(t.f.db, await of())));
});

test("a plain call leaves its log lines for 30 days, and a test's for 7", async () => {
  await t.act(BREAKS);
  const { page, app } = await openTestPage(t.deps, asking(), { version: (await next()).number });
  expect(page).not.toBeNull();
  const call = { tool: "act", input: { code: BREAKS }, watch: false };
  for (const which of [app.id, "long-work"]) await callFromPage(t.deps, { ...asking(), app: which }, call);
  await t.l.call("note", { what: "well" });
  await t.recorded();
  const kept = async () => (await t.f.db.select().from(schema.workspaceAppCalls)).length;
  // The one a Test run by hand made is in its own record.
  expect(await kept()).toBe(4);
  const ago = (days: number) => new Date(Date.now() + days * DAY);
  await forgetAppCalls(t.f.db, ago(8));
  expect(await kept()).toBe(3);
  await forgetAppCalls(t.f.db, ago(31));
  expect(await kept()).toBe(0);
});
