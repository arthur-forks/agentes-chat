// Throwaway: what the runner's verbs read by selector with no JavaScript. Not product code.
import { boot, median, MODE, ms, now, row, section, SITE, tried } from "./lib";

const b = await boot();
row("mode", MODE);
await b.act("open", [`${SITE}/form`]);
const show = (v: any) => {
  if (v?.failed) return `FAILED: ${v.failed}`;
  if (!v?.success) return `refused: ${v?.error}`;
  const { lifecycle: _l, origin: _o, ...rest } = v.data ?? {};
  return JSON.stringify(rest).slice(0, 420);
};
const read = async (what: string, command: string, args: string[]) => {
  const t0 = now();
  const r = await tried(() => b.act(command, args));
  row(what, `${command} ${args.join(" ")}`, show(r), ms(now() - t0));
  return r as any;
};

section("1. One element");
await read("its text", "get", ["text", "#title"]);
await read("an attribute", "get", ["attr", "#next", "href"]);
await read("an attribute that is not there", "get", ["attr", "#next", "data-none"]);
await read("an input's value", "get", ["value", "#kind"]);
await read("its markup", "get", ["html", "#rich"]);
await read("is it visible", "is", ["visible", "#late"]);
await read("is it checked", "is", ["checked", "#agree"]);
await read("its box", "get", ["box", "#save"]);
await read("an element that is not there", "get", ["text", "#nope"]);
await read("the page's address and title", "get", ["url"]);
await read("the page's title", "get", ["title"]);

section("2. A list of matches");
await read("how many match", "get", ["count", "li.row"]);
await read("text of a selector that matches twenty", "get", ["text", "li.row"]);
await read("an attribute of a selector that matches twenty", "get", ["attr", "li.row", "data-id"]);
await read("the third by a CSS selector", "get", ["text", "li.row:nth-child(3) .total"]);
await read("the third by the CLI's own nth", "find", ["nth", "2", "li.row", "text"]);
await read("filtered by an attribute", "get", ["count", 'li.row[data-state="due"]']);
await read("the whole list's markup in one call", "get", ["html", "#list"]);
{
  // Every row's text and one attribute, the only way the verbs give: a count, then two reads a row.
  const t0 = now();
  const n = Number((await b.act("get", ["count", "li.row"])).data?.count ?? 0);
  const out: string[] = [];
  for (let i = 1; i <= n; i++) {
    const text = (await b.act("get", ["text", `li.row:nth-child(${i})`])).data?.text;
    const id = (await b.act("get", ["attr", `li.row:nth-child(${i})`, "data-id"])).data?.value;
    out.push(`${id}:${String(text).slice(0, 12)}`);
  }
  row("twenty rows, text and an attribute each, one command at a time", `${1 + 2 * n} commands`, ms(now() - t0), out.slice(0, 3).join(" ; "));
  const t1 = now();
  const cmds = Array.from({ length: n }, (_, i) => [
    { command: "get", args: ["text", `li.row:nth-child(${i + 1})`] },
    { command: "get", args: ["attr", `li.row:nth-child(${i + 1})`, "data-id"] },
  ]).flat();
  const answers = (await b.batch(cmds)).answers;
  row("the same as one batch", `${cmds.length} commands`, ms(now() - t1), `${answers.filter((a) => a.success).length} answered`);
}

section("3. By role and exact name");
await read("a button by role and exact name, its text", "find", ["role", "button", "text", "--name", "Save", "--exact"]);
await read("a link by role and name, clicked", "find", ["role", "link", "click", "--name", "Invoice 3", "--exact"]);
await read("where that went", "get", ["url"]);
await b.act("open", [`${SITE}/form`]);

section("4. What a Visit must not get, and what the runner does today");
await read("JavaScript in the page", "eval", ["document.title + ' / ' + window.hidden"]);
await b.act("fill", ["#secret", "typed-by-plain-fill"]);
await read("the value of a password field after a plain fill", "get", ["value", "#secret"]);
await read("markup with a script and a handler in it", "get", ["html", "#rich"]);
await read("the whole page as text", "read", []);
await read("the accessibility snapshot", "snapshot", []);
await read("cookies", "cookies", []);
await read("a wait on a JavaScript expression", "wait", ["--fn", "1 + 1 === 2"]);

section("5. The time of one read (30 of each)");
for (const [what, command, args] of [
  ["text", "get", ["text", "#title"]],
  ["attribute", "get", ["attr", "#next", "href"]],
  ["count", "get", ["count", "li.row"]],
  ["markup", "get", ["html", "#list"]],
] as const) {
  const times: number[] = [];
  for (let i = 0; i < 30; i++) {
    const t0 = now();
    await b.act(command, [...args]);
    times.push(now() - t0);
  }
  row(what, `median ${ms(median(times))}`, `slowest ${ms(Math.max(...times))}`);
}
await b.close();
console.log("\ndone");
process.exit(0);
