// biome-ignore-all lint/suspicious/noExplicitAny: throwaway trial code that reads answers of no fixed shape
// Throwaway: a list in one command. Not product code. Every match's text and named attributes returned by a script
// of the runner's own, run in the page in a world of its own (the page's scripts can't reach or change it), at 20,
// 500 and 5,000 rows: the time, the answer's size, and what a cap cuts. Beside it: the same by the page's own world
// through `eval`, by role and name through Chrome's accessibility tree, and one verb a row.
import { boot, homeOf, kb, median, ms, now, row, scope, section, userOf, visit } from "./lib";

const b = await boot();
const app = scope("a0000001-0000-4000-8000-000000000001", "app-ledger", "Ledger app");
await b.call(app, { op: "list", path: "." });
const u = userOf(String(app.id));
const home = homeOf(u);
const v = await visit(u, "list");
await v.ask<any>("start", { profile: `${home}/profiles/acct-north`, port: "free" });

/** The runner's own script: nothing of the caller's is code, the selector and the names go in as values. */
const LIST = `((selector, names, maxRows, maxChars, how) => {
  const found = document.querySelectorAll(selector);
  const rows = [];
  let chars = 64;
  for (const el of found) {
    if (rows.length >= maxRows) break;
    const attrs = {};
    for (const n of names) { const a = el.getAttribute(n); if (a !== null) attrs[n] = a; }
    const text = (how === "shown" ? el.innerText : el.textContent) ?? "";
    const one = { text: text.replace(/\\s+/g, " ").trim().slice(0, 500), attrs };
    chars += JSON.stringify(one).length + 1;
    if (chars > maxChars) break;
    rows.push(one);
  }
  return { total: found.length, rows, cut: rows.length < found.length };
})`;
const call = (selector: string, names: string[], maxRows = 1e9, maxChars = 1e12, how = "written") =>
  `${LIST}(${JSON.stringify(selector)}, ${JSON.stringify(names)}, ${maxRows}, ${maxChars}, ${JSON.stringify(how)})`;
async function world() {
  const page = await v.ask<any>("page");
  const tree = await v.ask<any>("cdp", { method: "Page.getFrameTree", sessionId: page.sessionId });
  const t0 = now();
  const made = await v.ask<any>("cdp", {
    method: "Page.createIsolatedWorld",
    params: { frameId: tree.result.frameTree.frame.id, worldName: "runner-list" },
    sessionId: page.sessionId,
  });
  return {
    sessionId: page.sessionId as string,
    contextId: made.result.executionContextId as number,
    madeMs: now() - t0,
  };
}
async function own(w: Awaited<ReturnType<typeof world>>, expression: string, runs = 5) {
  const times: number[] = [];
  let value: any;
  for (let i = 0; i < runs; i++) {
    const r = await v.ask<any>("cdp", {
      method: "Runtime.evaluate",
      params: { expression, contextId: w.contextId, returnByValue: true },
      sessionId: w.sessionId,
      timeoutMs: 60_000,
    });
    if (!r.ok) return { said: r.error as string, value: null, ms: 0, chars: 0 };
    times.push(r.ms);
    value = r.result.result.value;
  }
  return { ms: median(times), chars: JSON.stringify(value ?? null).length, value };
}

for (const n of [20, 500, 5000]) {
  section(`${n} rows`);
  const opened = await v.ab(["open", `https://files.test/rows?n=${n}`], 30_000);
  row("the page", opened.ok ? `opened in ${ms(opened.ms)}` : opened.error);
  const w = await world();
  row("a world of the runner's own in the page", `made in ${ms(w.madeMs)} (once a page: a navigation ends it)`);
  const rows = await own(w, call("li.row", ["data-id", "data-state"]));
  row(
    "every row: its text and two named attributes",
    `${rows.value?.rows.length} of ${rows.value?.total}`,
    `median ${ms(rows.ms)} in Chrome (the request and its answer on the socket)`,
    `the answer ${kb(rows.chars)} (${rows.chars} characters)`,
    JSON.stringify(rows.value?.rows[0]),
  );
  const links = await own(w, call("li.row a", ["href"]));
  row(
    "every row's link: its text and where it leads",
    `${links.value?.rows.length} of ${links.value?.total}`,
    `median ${ms(links.ms)}`,
    `${links.chars} characters`,
  );
  const shown = await own(w, call("li.row", ["data-id", "data-state"], 1e9, 1e12, "shown"));
  row(
    "the same, the text as the page shows it (innerText, which makes Chrome lay the page out)",
    `median ${ms(shown.ms)}`,
  );
  const capped = await own(w, call("li.row", ["data-id", "data-state"], 1e9, 50_000));
  row(
    "capped at 50,000 characters (what one browser answer takes today)",
    `${capped.value?.rows.length} of ${capped.value?.total} rows`,
    `cut: ${capped.value?.cut}`,
    `median ${ms(capped.ms)}`,
    `${capped.chars} characters`,
  );
  const counted = await own(w, call("li.row", ["data-id", "data-state"], 1000));
  row(
    "capped at 1,000 rows",
    `${counted.value?.rows.length} of ${counted.value?.total} rows`,
    `cut: ${counted.value?.cut}`,
    `median ${ms(counted.ms)}`,
    `${counted.chars} characters`,
  );

  // The page's own world, through the `eval` verb, as a script would write it today.
  const evalTimes: number[] = [];
  let evalSaid = "";
  for (let i = 0; i < 3; i++) {
    const r = await v.ask<any>("ab", {
      args: [
        "eval",
        `JSON.stringify([...document.querySelectorAll("li.row")].map((el) => ({ text: el.textContent.replace(/\\s+/g, " ").trim(), attrs: { "data-id": el.getAttribute("data-id"), "data-state": el.getAttribute("data-state") } })))`,
      ],
      timeoutMs: 60_000,
      raw: true,
    });
    evalTimes.push(r.ms);
    const result = r.answer?.data?.result;
    evalSaid = r.answer?.success
      ? `the answer ${JSON.stringify(r.answer).length} characters${typeof result === "string" ? `, of them the list ${result.length}` : ""}: nothing of the command's cuts it`
      : `failed: ${String(r.answer?.error).slice(0, 120)}`;
  }
  row(
    "by `eval`, in the page's own world (one process started a command)",
    `median ${ms(median(evalTimes))}`,
    evalSaid,
  );

  // By role, through Chrome's accessibility tree.
  const doc = await v.ask<any>("cdp", { method: "DOM.getDocument", params: { depth: 0 }, sessionId: w.sessionId });
  const axTimes: number[] = [];
  let ax = "";
  for (let i = 0; i < 3; i++) {
    const r = await v.ask<any>("cdp", {
      method: "Accessibility.queryAXTree",
      params: { backendNodeId: doc.result.root.backendNodeId, role: "link" },
      sessionId: w.sessionId,
      timeoutMs: 120_000,
    });
    if (!r.ok) {
      ax = r.error;
      break;
    }
    axTimes.push(r.ms);
    ax = `${r.result.nodes.length} nodes, the answer ${kb(JSON.stringify(r.result).length)}, the first named ${JSON.stringify(r.result.nodes[0]?.name?.value)}`;
  }
  row(
    "by role (every link), through Chrome's accessibility tree",
    axTimes.length ? `median ${ms(median(axTimes))}` : "failed",
    ax,
  );
  const named = await v.ask<any>("cdp", {
    method: "Accessibility.queryAXTree",
    params: { backendNodeId: doc.result.root.backendNodeId, role: "link", accessibleName: `Invoice ${n}` },
    sessionId: w.sessionId,
    timeoutMs: 120_000,
  });
  row(
    `  one link by role and name ("Invoice ${n}")`,
    named.ok ? `${ms(named.ms)}, ${named.result.nodes.length} node` : named.error,
  );

  // One verb a row, as a script without a list verb would have to.
  if (n <= 500) {
    const t0 = now();
    const count = (await v.ab(["get", "count", "li.row"])).data?.count;
    let read = 0;
    for (let i = 1; i <= n; i++) {
      const text = await v.ab(["get", "text", `li.row:nth-child(${i})`]);
      const id = await v.ab(["get", "attr", `li.row:nth-child(${i})`, "data-id"]);
      if (text.ok && id.ok) read++;
    }
    row(
      "one verb a row (a count, then a text and an attribute each)",
      `${read} of ${count} rows`,
      ms(now() - t0),
      `${ms((now() - t0) / (2 * n + 1))} a command`,
    );
  } else
    row(
      "one verb a row",
      "not run at 5,000 (10,001 commands; at the pace measured at 500 rows it is that many times one command)",
    );
}

section("A page that changes the tools a script uses");
{
  await v.ab(["open", "https://files.test/rows?n=20"], 30_000);
  const w = await world();
  const poison = await v.ask<any>("cdp", {
    method: "Runtime.evaluate",
    params: {
      expression: `Document.prototype.querySelectorAll = () => []; Element.prototype.getAttribute = () => "changed by the page"; JSON.stringify = () => '"changed by the page"'; "done"`,
      returnByValue: true,
    },
    sessionId: w.sessionId,
  });
  row(
    "the page replaces querySelectorAll, getAttribute and JSON.stringify",
    poison.ok ? poison.result.result.value : poison.error,
  );
  const mine = await own(w, call("li.row", ["data-id"]), 1);
  row(
    "the runner's script in its own world",
    `${mine.value?.rows.length} of ${mine.value?.total} rows`,
    JSON.stringify(mine.value?.rows[0]),
  );
  const theirs = await v.ask<any>("cdp", {
    method: "Runtime.evaluate",
    params: { expression: call("li.row", ["data-id"]), returnByValue: true },
    sessionId: w.sessionId,
  });
  row(
    "the same script in the page's own world",
    JSON.stringify(theirs.result?.result?.value ?? theirs.error).slice(0, 160),
  );
  const viaEval = await v.ab(["eval", `document.querySelectorAll("li.row").length`]);
  row("`eval` (the page's own world)", JSON.stringify(viaEval.data?.result ?? viaEval.error).slice(0, 120));
  // A selector that is not a selector, and one that matches nothing.
  const bad = await v.ask<any>("cdp", {
    method: "Runtime.evaluate",
    params: { expression: call("li..row", []), contextId: w.contextId, returnByValue: true },
    sessionId: w.sessionId,
  });
  row(
    "a selector that is not one",
    bad.result?.exceptionDetails
      ? `an exception: ${String(bad.result.exceptionDetails.exception?.description).split("\n")[0]?.slice(0, 110)}`
      : JSON.stringify(bad.result?.result?.value),
  );
  const none = await own(w, call("li.nothing", []), 1);
  row("a selector nothing matches", JSON.stringify(none.value));
}
await v.ask("stop");
await v.end();
await b.close();
console.log("\ndone");
process.exit(0);
