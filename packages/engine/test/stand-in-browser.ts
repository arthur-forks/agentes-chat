/**
 * The stand-in computer of `visits-app.ts` with whole pages in its browsers: links are followed, forms sent and cookies kept
 * by the profile, as a real one does it, with no script run. What a site answers comes from `serve`.
 */
import type { VisitAnswer, VisitCommand, VisitRefusal, VisitTarget } from "@agenteschat/adapters";
import { type Document, type Element, Window } from "happy-dom";
import { type StandIn, standInComputer } from "./visits-app";

export type Serve = (request: Request, subject: string | null) => Response | Promise<Response>;
interface Tab {
  url: string;
  page: Document;
  /** What was typed in the page's fields, by their names. */
  typed: Map<string, string>;
  cookies: Map<string, string>;
  /** Whose certificate it shows. */
  subject: string | null;
}
const textOf = (element: Element) => (element.textContent ?? "").replace(/\s+/g, " ").trim();
const refused = (code: VisitRefusal["code"], more: Omit<VisitRefusal, "code"> = {}): VisitAnswer => ({
  refused: { code, ...more },
});
const said = (target: VisitTarget) => (typeof target === "string" ? target : `${target.role} "${target.name}"`);

function find(page: Document, target: VisitTarget): Element[] {
  if (typeof target === "string") return [...page.querySelectorAll(target)];
  const kinds: Record<string, string> = { link: "a[href]", button: "button" };
  return [...page.querySelectorAll(kinds[target.role] ?? "nothing")].filter((one) => textOf(one) === target.name);
}

export function standInBrowser(serve: Serve) {
  const computer: StandIn = standInComputer();
  const reader = new Window();
  const read = (html: string) => new reader.DOMParser().parseFromString(html, "text/html") as unknown as Document;
  const tabs = new Map<string, Tab>();
  /** The cookies of each profile, by host. */
  const kept = new Map<string, Map<string, string>>();
  const asked: string[] = [];

  computer.opens = (visit, profile) => {
    const cookies = profile ? (kept.get(profile) ?? new Map()) : new Map();
    if (profile) kept.set(profile, cookies);
    const subject = computer.shown.find((one) => one.visit === visit)?.name ?? null;
    tabs.set(visit, { url: "about:blank", page: read(""), typed: new Map(), cookies, subject });
  };
  computer.types = (visit, target, value) => {
    const [field] = find(tabs.get(visit)?.page as Document, target as VisitTarget);
    tabs.get(visit)?.typed.set(field?.getAttribute("name") ?? "", value);
  };

  /** Goes where a link, a form or an address leads. A file is answered and not shown. */
  async function go(tab: Tab, address: string, body?: URLSearchParams): Promise<Response> {
    let [url, sends] = [new URL(address, tab.url === "about:blank" ? undefined : tab.url), body];
    for (let hops = 0; hops < 10; hops++) {
      const { host } = url;
      const its = [...tab.cookies].flatMap(([key, value]) =>
        key.startsWith(`${host} `) ? [`${key.slice(host.length + 1)}=${value}`] : [],
      );
      const headers = { cookie: its.join("; ") };
      asked.push(url.href);
      const answer = await serve(
        new Request(url.href, { headers, ...(sends && { method: "POST", body: sends }) }),
        tab.subject,
      );
      for (const line of answer.headers.getSetCookie()) {
        const [, name = "", value = ""] = /^([^=]+)=([^;]*)/.exec(line) ?? [];
        if (/Max-Age=0/.test(line)) tab.cookies.delete(`${host} ${name}`);
        else tab.cookies.set(`${host} ${name}`, value);
      }
      const next = answer.headers.get("location");
      if (!next) {
        const isPage = answer.status < 598 && !answer.headers.has("content-disposition");
        if (isPage && answer.headers.get("content-type")?.startsWith("text/html")) {
          tab.url = url.href;
          tab.page = read(await answer.text());
          tab.typed = new Map();
          return new Response(null, { status: answer.status });
        }
        return answer;
      }
      [url, sends] = [new URL(next, url), undefined];
    }
    throw new Error("it leads round in circles");
  }
  /** What a press on it does, or null where that is nothing. */
  function press(tab: Tab, element: Element): Promise<Response> | null {
    const href = element.getAttribute("href");
    if (href) return go(tab, href);
    const form = element.closest("form");
    if (!form) return null;
    const fields = [...form.querySelectorAll("input[name]")].map(
      (field) => [field.getAttribute("name") ?? "", tab.typed.get(field.getAttribute("name") ?? "") ?? ""] as const,
    );
    const sent = new URLSearchParams(fields.map(([name, value]): [string, string] => [name, value]));
    return go(tab, form.getAttribute("action") ?? tab.url, sent);
  }

  async function does(command: VisitCommand, visit: string): Promise<VisitAnswer> {
    const tab = tabs.get(visit);
    if (!tab) throw new Error("no such browser");
    if (command.verb === "goto") {
      const { status } = await go(tab, command.url);
      return status === 599 ? refused("navigation_stalled", { what: command.url }) : { value: null };
    }
    if (command.verb === "download") {
      const { from } = command;
      const [element] = typeof from === "object" && "url" in from ? [] : find(tab.page, from);
      if (!element) return refused("element_not_found", { what: said(from as VisitTarget) });
      const answer = await press(tab, element);
      if (answer?.status === 598) return refused("navigation_stalled", { reason: "download" });
      if (!answer?.body)
        return refused("element_not_found", { what: said(from as VisitTarget), reason: "no_download" });
      return computer.makes("document", new Uint8Array(await answer.arrayBuffer()));
    }
    if (!("target" in command)) throw new Error(`the stand-in browser has no ${command.verb}`);
    const found = find(tab.page, command.target);
    if (command.verb === "all") {
      const rows = found.map((one) => ({
        text: textOf(one),
        attributes: Object.fromEntries(command.attributes.map((name) => [name, one.getAttribute(name)])),
      }));
      return { value: { rows, cut: false } };
    }
    const [element] = found;
    if (!element) return refused("element_not_found", { what: said(command.target) });
    if (command.verb === "click") {
      const answer = await press(tab, element);
      return answer?.status === 599 ? refused("navigation_stalled", { what: tab.url }) : { value: null };
    }
    if (command.verb === "fill") tab.typed.set(element.getAttribute("name") ?? "", command.text);
    return { value: command.verb === "text" ? textOf(element) : null };
  }
  computer.does = does;

  return Object.assign(computer, {
    asked,
    kept,
    /** Somebody at the page of a Visit: types in its fields and presses, as with their own hands. */
    async person(visit: string, fields: Record<string, string>, button: string) {
      const tab = tabs.get(visit);
      if (!tab) throw new Error("no such page");
      for (const [name, value] of Object.entries(fields)) tab.typed.set(name, value);
      const [element] = find(tab.page, { role: "button", name: button });
      if (!element) throw new Error(`no button "${button}" on ${tab.page.body?.innerHTML}`);
      await press(tab, element);
    },
  });
}
export type StandInBrowser = ReturnType<typeof standInBrowser>;
