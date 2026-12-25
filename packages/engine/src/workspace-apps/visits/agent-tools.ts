/**
 * The browser of an agent whose work came with a page of the app's (ADR 0411 §10): the ordinary browser tools, by their own
 * names, on that page and nowhere else, for that one run. In every other run they are the agent's own browser's, untouched.
 *
 * What the page may do is the computer's to hold, and whether it is the run's still `by-agent.ts` asks each time. Here is only
 * how those few things are offered: no other tab, computer or browser profile, no login of the Vault and no file either way.
 */
import type { VisitDrive, VisitScreen } from "@agenteschat/adapters";
import { assignedTo } from "../../authority";
import {
  type BrowserToolSource,
  MAX_PLAN_STEPS,
  NO_JUDGE,
  openingRefusal,
  PAGE_UNTRUSTED_NOTE,
  stepOf,
  trailOf,
  wrapPage,
} from "../../browser/tools";
import type { Judge } from "../../judge";
import { recordRead } from "../../outbound";
import {
  type ActTarget,
  createLookMemory,
  createTargetCache,
  FRESH_LOOK_MS,
  findInPage,
  formatPlanReport,
  KNOWN_LOOK_MS,
  observeSnapshot,
  type PageAnswer,
  runPlan,
  type ScreenAction,
  type ScreenActOutcome,
  type ScreenObservation,
  type ScreenStep,
  type ScreenSurface,
} from "../../screen";
import type { JsonSchema } from "../../tools/json-schema";
import type { ToolContext, ToolDefinition, ToolOutput, ToolSource } from "../../tools/types";
import { neutralizeUntrusted } from "../../untrusted";
import { type AgentPage, type AgentPages, PageRefusal } from "./by-agent";

/** Each with what it does there. One that isn't here isn't offered: other tabs, files, passwords made up, profiles, people. */
const OFFERED: Record<string, string> = {
  browser_do:
    "Works on the app's page, several steps in one call: each finds its target on the page as it is then, acts, waits for the page to settle, and stops the plan where it fails. It answers with what changed.",
  browser_open: "Opens another address of the app's own sites on this page. Any other site is refused.",
  browser_back: "Goes back a page.",
  browser_read:
    "Reads the page as it is now, with a number for each thing you can act on (`e7`). Give `find` to get only the lines that answer something, or `selector` for one part.",
  browser_click: "Clicks an element, by its number (`e7`) or in words.",
  browser_fill: "Clears a field and types in it. Never a password: use browser_type_secret.",
  browser_select: "Picks an option of a list.",
  browser_check: "Ticks or unticks a box.",
  browser_press: "Presses a key where the page's focus is.",
  browser_scroll: "Scrolls the page, or a list on it.",
  browser_wait: "Waits until something is on the page: in words (`until`), a text, or an element (`selector`).",
  browser_type_secret:
    "Has the platform type a field of the app's account into the page. Give `secret`, the field's name. You never see the value: the field shows dots, and the page is read to you with dots in its place.",
  browser_solve:
    "Has a verification challenge (captcha) that blocks the page solved, and its form sent. Fill in the rest of the form first.",
  browser_screenshot: "Shows you the page as a picture, for how it looks. To know what it says, browser_read is exact.",
};
/** What these take in the agent's own browser and not here. */
const NOT_HERE = ["computer", "viewport", "login", "targets", "interactive_only"];
const WAITS = ["until", "text", "selector", "timeout_seconds"];

/** The tool's own schema, without what this page has nothing of. */
function schemaOf({ name, inputSchema }: ToolDefinition): JsonSchema {
  if (name === "browser_screenshot") return { type: "object", properties: {}, additionalProperties: false };
  const without = (schema: JsonSchema): JsonSchema => {
    const properties = Object.entries(schema.properties ?? {}).filter(([key]) =>
      name === "browser_wait" ? WAITS.includes(key) : !NOT_HERE.includes(key),
    );
    return { ...schema, properties: Object.fromEntries(properties) };
  };
  const own = without(inputSchema);
  const { steps, ...rest } = own.properties as Record<string, { items?: JsonSchema }>;
  return steps?.items ? { ...own, properties: { ...rest, steps: { ...steps, items: without(steps.items) } } } : own;
}

const WAIT_MS = 30_000;
const WAY = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] } as const;
/** An element goes by the number the page gave it, and by nothing else: no point of it, no picture. */
const spotOf = (at: ActTarget) => {
  if ("ref" in at) return { seen: at.ref.replace(/^@/, "") };
  throw new PageRefusal("Name an element of the page by its number (browser_read gives them).");
};

/** What a plan's action is there. */
function driveOf(
  action: Exclude<ScreenAction, { kind: "type_secret" | "pause" }>,
): Exclude<VisitDrive, { does: "secret" }> {
  switch (action.kind) {
    case "open":
      return { does: "open", url: action.url };
    case "back":
      return { does: "back" };
    case "click":
      return { does: "click", at: spotOf(action.at), ...(action.holdMs ? { holdMs: action.holdMs } : {}) };
    case "hover":
      return { does: "hover", at: spotOf(action.at) };
    case "check":
    case "uncheck":
      return { does: "check", at: spotOf(action.at), on: action.kind === "check" };
    case "fill":
      return { does: "fill", at: spotOf(action.at), text: action.text };
    case "select":
      return { does: "select", at: spotOf(action.at), value: action.value };
    case "press":
      return { does: "press", key: action.key, count: action.count ?? 1, intervalMs: action.intervalMs ?? 0 };
    case "scroll": {
      const [x, y] = WAY[action.direction];
      const by = { does: "scroll", x: x * action.pixels, y: y * action.pixels } as const;
      return "at" in action ? { ...by, at: spotOf(action.at) } : by;
    }
    default:
      throw new PageRefusal("That isn't done in a browser.");
  }
}

const observationOf = ({ url, text, cut }: VisitScreen): ScreenObservation =>
  observeSnapshot({
    url,
    text: cut ? `${text}\n- text: (the page goes on: read a part of it with \`selector\`)` : text,
  });

/** The page as a screen that plans work on (ADR 0054). */
export function pageSurface(
  pages: Pick<AgentPages, "drive" | "type">,
  runId: string,
  { signal, onLook }: { signal?: AbortSignal; onLook?: (screen: ScreenObservation) => void } = {},
): ScreenSurface {
  const seen = (screen: VisitScreen | null) => {
    if (!screen) return null;
    const its = observationOf(screen);
    onLook?.(its);
    return its;
  };
  const observe = async () => {
    // It went on to another page as it was looked at.
    for (let tries = 0; tries < 3; tries++) {
      const did = await pages.drive(runId, { does: "see" }, signal);
      const its = "screen" in did ? seen(did.screen) : null;
      if (its) return its;
    }
    throw new PageRefusal("The page keeps changing: read it again in a moment.");
  };
  return {
    observe,
    async perform(action): Promise<ScreenActOutcome> {
      if (action.kind === "pause") {
        await Bun.sleep(action.ms);
        return { ok: true, observation: null };
      }
      try {
        if (action.kind === "type_secret") {
          if ("login" in action) throw new PageRefusal("No login of the Vault is typed on an app's page.");
          const did = await pages.type(runId, spotOf(action.at), action.secret, signal);
          const its = "screen" in did ? did : { screen: null };
          return { ok: true, observation: seen(its.screen), typed: action.secret };
        }
        const did = await pages.drive(runId, driveOf(action), signal);
        return { ok: true, observation: "screen" in did ? seen(did.screen) : null };
      } catch (error) {
        if (error instanceof PageRefusal) return { ok: false, error: error.message };
        throw error;
      }
    },
    async read(query): Promise<PageAnswer> {
      const did = await pages.drive(runId, { does: "read", ...query }, signal);
      if ("items" in did || "text" in did) return did as PageAnswer;
      throw new PageRefusal("The page couldn't be read.");
    },
    async waitFor(css, ms) {
      const did = await pages.drive(runId, { does: "wait", css, ms }, signal);
      return "found" in did && did.found;
    },
  };
}

export interface PageToolDeps {
  /** The agent's own. */
  browser: Pick<BrowserToolSource, "name" | "tools" | "parts">;
  /** Null: this server's apps open no browser. */
  pages: AgentPages | null;
  judge?: Judge;
  now?: () => number;
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const failed = (content: string): ToolOutput => ({ content, isError: true });
/** What a person would be asked in the agent's own browser. */
const NOBODY = "Nobody can be asked from here: say in your answer that a person has to do it.";

/** In place of the agent's own browser tools in the list of the Tool Gateway's sources. */
export function createPageToolSource({ browser, pages, judge = NO_JUDGE, now = Date.now }: PageToolDeps): ToolSource {
  const looks = createLookMemory(now);
  const cache = createTargetCache();

  async function plan(ctx: ToolContext, page: AgentPage, asked: ScreenStep[], isPlan: boolean): Promise<ToolOutput> {
    if (!pages) return failed("");
    for (const { do: does, url } of asked) {
      const refused = does === "open" && url ? await openingRefusal(ctx, url) : null;
      if (refused) return refused;
    }
    const key = `visit:${page.visit}`;
    const scripts = asked.flatMap(({ code }) => code ?? []);
    const { runId, signal } = ctx;
    const report = await runPlan(
      {
        ...{ judge, orgId: ctx.orgId, agentId: ctx.agentId, runId, signal, cache, scope: key, now },
        surface: pageSurface(pages, runId, { signal, onLook: (screen) => looks.remember(key, screen) }),
        mayOpen: async (url) => (await openingRefusal(ctx, url))?.content ?? null,
        onScriptRead: (text, url) =>
          recordRead(runId, "browser_do", text, url ? { url } : undefined, scripts.splice(0)),
        last: looks.within(key, FRESH_LOOK_MS),
        before: looks.within(key, KNOWN_LOOK_MS),
      },
      asked,
    );
    const { summary, screen, failed: isFailed } = formatPlanReport(report);
    const url = report.after?.url;
    const isNothingDone = report.steps.every(({ status, ran }) => status !== "done" && !ran);
    return {
      content: screen ? `${summary}\n${wrapPage(screen)}` : summary,
      ...(isFailed && isNothingDone ? { isError: true } : {}),
      data: { ...(url ? { url } : {}), ...(isPlan ? { browserTrail: trailOf(report) } : {}) },
    };
  }

  async function read(ctx: ToolContext, runId: string, input: Record<string, unknown>): Promise<ToolOutput> {
    if (!pages) return failed("");
    const [css, question] = [str(input.selector), str(input.find)];
    if (css) {
      const did = await pages.drive(runId, { does: "read", css, all: false, from: 0 }, ctx.signal);
      const its = "text" in did ? did : { text: null, more: undefined };
      if (its.text === null) return failed("Nothing on the page matches that selector.");
      return { content: wrapPage(its.more ? `${its.text}\n(it goes on)` : its.text) };
    }
    const screen = await pageSurface(pages, runId, { signal: ctx.signal }).observe();
    const { orgId, agentId } = ctx;
    const data = screen.url ? { url: screen.url } : {};
    const head = screen.url ? `Page: ${neutralizeUntrusted(screen.url)}\n` : "";
    if (question) {
      const its = { judge, orgId, agentId, runId, question, observation: screen };
      const found = await findInPage(its).catch(() => null);
      if (found && found.answered !== "no")
        return { content: `${head}Where the page answers ${JSON.stringify(question)}:\n${wrapPage(found.text)}`, data };
      if (found) return { content: `${head}Nothing on the page answers ${JSON.stringify(question)}.`, data };
    }
    return { content: `${head}${wrapPage(screen.lines.join("\n") || "(the page is empty)")}`, data };
  }

  async function wait(ctx: ToolContext, page: AgentPage, input: Record<string, unknown>): Promise<ToolOutput> {
    if (!pages) return failed("");
    const seconds = typeof input.timeout_seconds === "number" ? input.timeout_seconds : WAIT_MS / 1000;
    const css = str(input.selector);
    if (css) {
      const did = await pages.drive(ctx.runId, { does: "wait", css, ms: seconds * 1000 }, ctx.signal);
      return "found" in did && did.found ? { content: "It's there." } : failed("It didn't show up in that time.");
    }
    const [until, text] = [str(input.until), str(input.text)];
    if (!until && !text) return failed("Say what to wait for: until, text or selector.");
    return plan(ctx, page, [{ do: "wait", ...(until ? { until } : { text }), seconds }], false);
  }

  /** What one of them does here. */
  async function does(name: string, input: Record<string, unknown>, ctx: ToolContext, page: AgentPage) {
    if (!pages) return failed("");
    const { runId, signal } = ctx;
    if (name === "browser_do") {
      const asked = (Array.isArray(input.steps) ? input.steps : []).map(stepOf);
      if (asked.length === 0 || asked.length > MAX_PLAN_STEPS || asked.some((one) => one === null))
        return failed("Give `steps`, each with a known `do`.");
      return plan(ctx, page, asked as ScreenStep[], true);
    }
    if (name === "browser_open") {
      const url = str(input.url);
      return /^https:\/\//i.test(url)
        ? plan(ctx, page, [{ do: "open", url }], false)
        : failed("Give a full address of the app's own sites, starting with https://.");
    }
    if (name === "browser_read") return read(ctx, runId, input);
    if (name === "browser_wait") return wait(ctx, page, input);
    if (name === "browser_screenshot") {
      const { data, width, height } = await pages.look(runId, signal);
      const images = [{ mediaType: "image/jpeg", data }];
      return { content: `The page now, ${width}×${height}. ${PAGE_UNTRUSTED_NOTE}`, images };
    }
    if (name === "browser_solve") {
      const detect = async () => {
        const did = await pages.drive(runId, { does: "captcha" }, signal);
        if ("captcha" in did) return did.captcha;
        throw new PageRefusal("The page couldn't be looked over.");
      };
      const { machineId, protocol } = page;
      return browser.parts.solve(ctx, { machineId, protocol, detect, byHand: NOBODY });
    }
    const step = browser.parts.stepOf(name, input);
    if (step === null) return failed("This browser doesn't do that.");
    return typeof step === "string" ? failed(step) : plan(ctx, page, [step], false);
  }

  function toolsOf(page: AgentPage, ctx: ToolContext): ToolDefinition[] {
    return browser.parts.definitions.flatMap((own) => {
      const description = OFFERED[own.name];
      // A computer brain sees no picture that a tool answers with.
      if (!description || (own.name === "browser_screenshot" && ctx.bridge)) return [];
      if (own.name === "browser_type_secret" && page.fields.length === 0) return [];
      const { name, scope, whyAsks } = own;
      return {
        ...{ name, description, scope, inputSchema: schemaOf(own), readsOutside: true, ...(whyAsks && { whyAsks }) },
        execute: async (input, at) => {
          try {
            return await does(name, input, at, page);
          } catch (error) {
            if (error instanceof PageRefusal) return failed(error.message);
            throw error;
          }
        },
      } satisfies ToolDefinition;
    });
  }

  return {
    name: browser.name,
    async tools(ctx, run) {
      // Read off whoever is behind the run where that is known: hardly any has a page.
      const isPlain = run && !assignedTo(await run.authority)?.visitId;
      const page = isPlain ? null : await pages?.of(ctx.runId);
      return page ? toolsOf(page, ctx) : browser.tools(ctx, run);
    },
  };
}
