// biome-ignore-all lint/suspicious/noExplicitAny: throwaway trial code that reads answers of no fixed shape
// Throwaway: an app's browser held to its verb list. Not product code. First the runner as written, through the
// server's own request: which commands it takes, and what a value it typed for the Vault looks like in every read
// afterwards. Then a gate made here for the trial: the app's verbs alone, each answered by a script of the runner's
// own in the page or by one fixed command, with the typed value masked for the Visit's life and its field refused.
import { createHash } from "node:crypto";
import { existsSync, renameSync } from "node:fs";
import { ARMED_TTL_MS, RunnerVault } from "../../../../apps/server/runner/vault";
import { sealSecret, vaultAad } from "../../../../packages/adapters/src/secret-box";
import { boot, homeOf, ms, now, row, scope, section, sh, trustStandIns, userOf, visit } from "./lib";

const b = await boot();
const app = scope("a0000001-0000-4000-8000-000000000001", "app-ledger", "Ledger app");
await b.call(app, { op: "list", path: "." });
const u = userOf(String(app.id));
const home = homeOf(u);
trustStandIns(u);
const FORM = "https://files.test/form?page=mirror";
const SECRET = "Tr1al-Secret-AAAA";
const brief = (v: unknown, n = 150) =>
  JSON.stringify(v, (k, x) => (k === "lifecycle" || k === "origin" ? undefined : x))?.slice(0, n);
/** A field's number in a snapshot, by its name. */
const refOf = (data: any, label: string) =>
  Object.entries((data?.refs ?? {}) as Record<string, { name?: string }>).find(([, x]) => x.name === label)?.[0];
const holds = (v: unknown, secret = SECRET) => {
  const text = JSON.stringify(v ?? "");
  const variants = {
    "as typed": secret,
    reversed: [...secret].reverse().join(""),
    "spaced out": [...secret].join(" "),
    "as base64": btoa(secret),
  };
  const found = Object.entries(variants)
    .filter(([, x]) => text.includes(x))
    .map(([k]) => k);
  return found.length ? `HOLDS THE VALUE (${found.join(", ")})` : text.includes("[secret:") ? "masked" : "not there";
};

section("1. The runner as written: which commands it takes for a browser");
{
  await b.act(app, "open", [FORM], {}, 60);
  const tries: [string, string[]][] = [
    ["eval", ["1 + 1"]],
    ["wait", ["--fn", "document.title.length > 0"]],
    ["get", ["html", "body"]],
    ["get", ["text", "body"]],
    ["snapshot", []],
    ["read", []],
    ["cookies", []],
    ["storage", ["local"]],
    ["network", ["requests"]],
    ["console", []],
    ["clipboard", ["read"]],
    ["pdf", ["page.pdf"]],
    ["screenshot", []],
    ["set", ["offline", "off"]],
    ["tab", ["list"]],
    ["state", ["save", "state.json"]],
    ["fill", ["#name", "--version"]],
    ["fill", ["#not-there", "--version"]],
  ];
  for (const [command, args] of tries) {
    const r = await b.act(app, command, args, {}, 30);
    const refused = !r.success && /^refused by the runner/.test(r.error ?? "");
    row(
      `${command} ${args.join(" ")}`,
      refused
        ? `refused before the browser (${r.code ?? "?"}): ${String(r.error).replace("refused by the runner: ", "").slice(0, 90)}`
        : r.success
          ? `taken: ${brief(r.data, 110)}`
          : `taken, and failed in the browser: ${String(r.error).slice(0, 90)}`,
    );
  }
  row("what #name holds after that last one", brief((await b.act(app, "get", ["value", "#name"])).data));
}

section("2. The runner as written: a value typed for the Vault, then read every way");
{
  await b.act(app, "open", [FORM], {}, 60);
  const snap = await b.act(app, "snapshot", ["-i"], {}, 30);
  const ref = (label: string) => refOf(snap.data, label);
  const refs = { password: ref("Password"), token: ref("Token") };
  row("the fields by the snapshot's own numbers (the command takes no selector)", refs);
  const type = async (field: string | undefined, value: string, rule = "exact:https://files.test") => {
    const key = (await b.call(app, { op: "vault.key" })).vaultKey as { keyId: string; publicKey: string };
    const box = await sealSecret(
      key.publicKey,
      value,
      vaultAad({ keyId: key.keyId, agentId: String(app.id), use: { kind: "fill", rule } }),
    );
    const t0 = now();
    const r = await b.act(
      app,
      "agentes:type_vault",
      [`@${field}`, rule, JSON.stringify({ keyId: key.keyId, box })],
      {},
      30,
    );
    return `${r.success ? "typed" : `refused (${r.code ?? "?"}): ${String(r.error).slice(0, 110)}`} in ${ms(now() - t0)}${r.success ? `: ${brief(r.data, 90)}` : ""}`;
  };
  row("typed into the password field, sealed to a one-use key", await type(refs.password, SECRET));
  row("typed into a field that is not a password field (a token)", await type(refs.token, SECRET));
  row("the same value for another site's rule", await type(refs.password, SECRET, "exact:https://portal.test"));
  const reads: [string, string, string[]][] = [
    ["the field's own value", "get", ["value", "#secret"]],
    ["the page's copy of it", "get", ["text", "#mirror"]],
    ["the page's copy, reversed", "get", ["text", "#mirror-reversed"]],
    ["the page's copy, a space between letters", "get", ["text", "#mirror-spaced"]],
    ["the page's copy, as base64", "get", ["text", "#mirror-b64"]],
    ["a script that reads the field", "eval", ["document.querySelector('#secret').value"]],
    ["a script that reads it reversed", "eval", ["[...document.querySelector('#secret').value].reverse().join('')"]],
    [
      "a script that reads its letters as numbers",
      "eval",
      ["[...document.querySelector('#secret').value].map((c) => c.charCodeAt(0)).join(',')"],
    ],
    ["the whole page as text", "get", ["text", "body"]],
    ["the whole page's markup", "get", ["html", "body"]],
    ["the snapshot", "snapshot", []],
  ];
  for (const [label, command, args] of reads) {
    const r = await b.act(app, command, args, {}, 30);
    const numbers = [...SECRET].map((c) => c.charCodeAt(0)).join(",");
    row(
      `  ${label}`,
      r.success
        ? JSON.stringify(r.data).includes(numbers)
          ? "HOLDS THE VALUE (as numbers)"
          : holds(r.data)
        : `failed: ${String(r.error).slice(0, 80)}`,
      r.success ? brief(r.data?.text ?? r.data?.value ?? r.data?.result ?? "", 60) : "",
    );
  }
  // Copy and paste: out of the password field, and out of the page's copy of it.
  await b.act(app, "click", ["#secret"]);
  await b.act(app, "press", ["Control+a"]);
  await b.act(app, "press", ["Control+c"]);
  await b.act(app, "click", ["#paste"]);
  await b.act(app, "press", ["Control+v"]);
  const pasted = await b.act(app, "get", ["value", "#paste"]);
  row("  copied out of the password field and pasted into another", holds(pasted.data), brief(pasted.data, 60));
  // A short value, and one with characters an answer writes differently.
  for (const value of ["739", 'p"a\\ss-Wörd-77']) {
    await b.act(app, "open", [FORM], {}, 60);
    const again = await b.act(app, "snapshot", ["-i"], {}, 30);
    const field = refOf(again.data, "Password");
    const typed = await type(field, value);
    const mirror = await b.act(app, "get", ["text", "#mirror"]);
    row(
      `  a value like ${JSON.stringify(value)}: the page's copy of it`,
      typed.startsWith("typed")
        ? JSON.stringify(mirror.data).includes(JSON.stringify(value).slice(1, -1)) ||
          String(mirror.data?.text) === value
          ? "HOLDS THE VALUE"
          : holds(mirror.data, value)
        : typed,
      brief(mirror.data?.text, 50),
    );
  }
  // How long the masking lasts: the runner's own Vault with its clock moved.
  let clock = Date.now();
  const vault = new RunnerVault(() => clock);
  vault.arm("visit", "vault", SECRET);
  const at = (minutes: number) => {
    clock += minutes * 60_000;
    return (vault.redactor("visit")?.(`the page says ${SECRET}`) ?? `the page says ${SECRET}`).includes(SECRET)
      ? "in the clear"
      : "masked";
  };
  row(`how long a typed value stays masked (${ARMED_TTL_MS / 60_000} minutes in the code)`, {
    "at once": at(0),
    "9 minutes on": at(9),
    "11 minutes on": at(2),
    "an hour on": at(49),
  });
  await b.call(app, { op: "browser.stop" });
}

// ── A gate for the trial ────────────────────────────────────────────────────
const v = await visit(u, "gate");
await v.ask<any>("start", { profile: `${home}/profiles/acct-north`, port: "free" });
type Target = string | { role: string; name: string };
class Refused extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
/** The runner's own script: the target found, the masked field known by the element itself, whatever names it. */
const FIND = `((target) => {
  globalThis.__masked ??= new WeakSet();
  const roles = { button: "button,[role=button],input[type=submit],input[type=button]", link: "a[href],[role=link]", textbox: "input:not([type]),input[type=text],input[type=password],input[type=email],textarea,[role=textbox]", checkbox: "input[type=checkbox],[role=checkbox]", combobox: "select,[role=combobox]", heading: "h1,h2,h3,h4,h5,h6,[role=heading]", listitem: "li,[role=listitem]" };
  const nameOf = (el) => (el.getAttribute("aria-label") ?? (el.labels && el.labels[0] ? el.labels[0].textContent : null) ?? el.getAttribute("placeholder") ?? el.textContent ?? "").replace(/\\s+/g, " ").trim();
  if (typeof target === "string") return document.querySelector(target);
  return [...document.querySelectorAll(roles[target.role] ?? "[role=" + CSS.escape(target.role) + "]")].find((el) => nameOf(el) === target.name) ?? null;
})`;
const inPage = async (body: string, target: Target, extra: unknown[] = []) => {
  const r = await v.ask<any>("own", {
    expression: `(() => { const el = ${FIND}(${JSON.stringify(target)}); const args = ${JSON.stringify(extra)}; ${body} })()`,
    mask: true,
  });
  if (!r.ok) throw new Refused("no_browser", r.error ?? "the browser did not answer");
  if (r.exception) throw new Refused(/not a valid selector/.test(r.exception) ? "bad_target" : "failed", r.exception);
  if (r.value?.refused) throw new Refused(r.value.refused, r.value.why ?? r.value.refused);
  return r.value;
};
const NOT_FOUND = `if (!el) return { refused: "element_not_found", why: "nothing matches" };`;
/** A read of the page itself, by whatever name: refused. */
const WHOLE = `if (el === document.documentElement || el === document.body || el === document.head) return { refused: "whole_page", why: "a read takes an element, not the page" };`;
const MASKED = `if (globalThis.__masked.has(el) || [...el.querySelectorAll?.("input,textarea") ?? []].some((x) => globalThis.__masked.has(x))) return { refused: "field_masked", why: "a secret was typed there" };`;
let mark = 0;
const marked = async (target: Target, secret: boolean) =>
  inPage(
    `${NOT_FOUND} ${secret ? "globalThis.__masked.add(el);" : ""} el.setAttribute("data-runner-fill", args[0]); return { ok: true };`,
    target,
    [`m${++mark}`],
  );
const unmark = () =>
  v.ask<any>("own", {
    expression: `document.querySelectorAll("[data-runner-fill]").forEach((el) => el.removeAttribute("data-runner-fill"))`,
  });
const command = async (args: string[], timeoutMs = 30_000) => {
  const r = await v.ask<any>("ab", { args, timeoutMs, mask: true });
  if (r.answer?.success !== true)
    throw new Refused(
      /not found|no element|Timed out|waiting for/i.test(String(r.answer?.error)) ? "element_not_found" : "failed",
      String(r.answer?.error).slice(0, 160),
    );
  return r.answer.data;
};
const on = async (target: Target) => {
  await marked(target, false);
  return `[data-runner-fill="m${mark}"]`;
};
const SAFE_HTML = `${NOT_FOUND} ${WHOLE} ${MASKED}
  const copy = el.cloneNode(true);
  const all = [copy, ...copy.querySelectorAll("*")];
  for (const node of all) {
    if (/^(script|style|iframe|object|embed|template|noscript|link|meta|base)$/i.test(node.localName)) { node.remove(); continue; }
    for (const a of [...node.attributes]) {
      const value = a.value.replace(/[\\u0000-\\u0020]/g, "").toLowerCase();
      if (/^on/i.test(a.name) || a.name === "srcdoc" || a.name === "data-runner-fill" || ((a.name === "href" || a.name === "src" || a.name === "action" || a.name === "formaction" || a.name === "xlink:href") && /^(javascript|data|vbscript):/.test(value))) node.removeAttribute(a.name);
    }
  }
  return { html: copy.outerHTML.slice(0, args[0]) };`;
/** The app's verbs, and nothing else. */
const gate: Record<string, (...a: any[]) => Promise<unknown>> = {
  goto: async (url: string) => {
    if (!/^https:\/\//i.test(url)) throw new Refused("insecure_address", `${url} is not an https address`);
    return (await command(["open", url])).url;
  },
  click: async (t: Target) => command(["click", await on(t)]).finally(unmark),
  fill: async (t: Target, value: string) => {
    await marked(t, false);
    const r = await v.ask<any>("typeMarked", { mark: `m${mark}`, value });
    await unmark();
    if (!r.typed) throw new Refused("failed", String(r.why));
    return "filled";
  },
  fillSecret: async (t: Target, name: string) => {
    // The value never passes through here in a real Visit: the platform seals it to the runner. Here it is a fixed one.
    const value = secrets[name];
    if (!value) throw new Refused("failed", "no such secret");
    await v.ask("arm", { name, value });
    await marked(t, true);
    const r = await v.ask<any>("typeMarked", { mark: `m${mark}`, value });
    await unmark();
    if (!r.typed) throw new Refused("failed", String(r.why));
    return "typed";
  },
  select: async (t: Target, value: string) => command(["select", await on(t), value]).finally(unmark),
  press: async (key: string) => command(["press", key]),
  waitFor: async (t: Target, timeoutMs = 3000) => {
    const until = now() + timeoutMs;
    for (;;) {
      const found = await inPage(`return { found: !!el };`, t);
      if (found.found) return "there";
      if (now() > until) throw new Refused("element_not_found", `nothing matched in ${timeoutMs} ms`);
      await Bun.sleep(50);
    }
  },
  text: async (t: Target) =>
    (
      await inPage(
        `${NOT_FOUND} ${WHOLE} ${MASKED} return { text: (el.textContent ?? "").replace(/\\s+/g, " ").trim().slice(0, 50000) };`,
        t,
      )
    ).text,
  attr: async (t: Target, name: string) =>
    (await inPage(`${NOT_FOUND} ${MASKED} return { value: el.getAttribute(args[0]) };`, t, [name])).value,
  all: async (selector: string, names: string[] = []) =>
    inPage(
      `const found = [...document.querySelectorAll(args[0])]; const rows = []; for (const x of found.slice(0, 1000)) { if (globalThis.__masked.has(x)) continue; const attrs = {}; for (const n of args[1]) { const a = x.getAttribute(n); if (a !== null) attrs[n] = a; } rows.push({ text: (x.textContent ?? "").replace(/\\s+/g, " ").trim().slice(0, 500), attrs }); } return { total: found.length, rows };`,
      "html",
      [selector, names],
    ),
  html: async (t: Target) => (await inPage(SAFE_HTML, t, [50_000])).html,
  screenshot: async () => (await command(["screenshot"])).path,
  pdf: async (name: string) => (await command(["pdf", name])).path,
  close: async () => "closed",
};
const secrets: Record<string, string> = { password: SECRET };
const call = async (verb: string, ...args: unknown[]) => {
  const t0 = now();
  const run = gate[verb];
  if (!run) return { refused: "not_a_verb", ms: 0 };
  try {
    const value = await run(...args);
    return { value, ms: now() - t0 };
  } catch (error) {
    return error instanceof Refused
      ? { refused: error.code, why: error.message.slice(0, 110), ms: now() - t0 }
      : { refused: "failed", why: String(error).slice(0, 110), ms: now() - t0 };
  }
};
const told = (r: any) =>
  (r.refused ? `${r.refused}${r.why ? `: ${r.why}` : ""}` : brief(r.value, 130)) + ` (${ms(r.ms)})`;

section("3. The gate: the app's verbs on a form");
{
  row("goto", told(await call("goto", FORM)));
  row("goto a plain-HTTP address", told(await call("goto", "http://plain.test/form")));
  row("fill by selector", told(await call("fill", "#name", "Made Up Bakery")));
  row("fill by role and name", told(await call("fill", { role: "textbox", name: "Tax id" }, "00.000.000/0001-00")));
  row("select", told(await call("select", "#kind", "b")));
  row("click by role and name", told(await call("click", { role: "button", name: "Save" })));
  row("text", told(await call("text", "#out")));
  row("attr", told(await call("attr", "#list li:nth-child(4)", "data-state")));
  row("waitFor something that is there", told(await call("waitFor", "#save")));
  row("waitFor something that never comes (3 s)", told(await call("waitFor", "#never")));
  row("click something that is not there", told(await call("click", "#never")));
  row("text of something that is not there", told(await call("text", { role: "button", name: "Nope" })));
  row("all", told(await call("all", "li.row", ["data-id"])));
  row(
    "a fill whose value looks like a switch of the command",
    told(await call("fill", "#name", "--version")),
    `the field then: ${told(await call("attr", "#name", "id"))}`,
  );
  for (const verb of ["eval", "wait", "snapshot", "read", "cookies", "get", "storage", "network", "tab", "clipboard"])
    row(`${verb} (not one of the app's verbs)`, told(await call(verb, "document.title")));
}

section("4. The gate: markup with its scripts and handlers gone");
{
  await v.ask("own", { expression: "1" });
  // Markup a hostile page might hold, put there by the page's own world.
  const evil = `<b>kept</b><script>window.x=1</script><img src="/pixel.png" onerror="window.e=1"><a href="javascript:alert(1)">j</a><a href=" JaVaScRiPt:alert(2)">j2</a><a href="\tjava\nscript:alert(3)">j3</a><svg><script>window.s=1</script><a xlink:href="javascript:alert(4)">s</a></svg><iframe srcdoc="<script>parent.f=1</script>"></iframe><form action="javascript:alert(5)"><button formaction="javascript:alert(6)">b</button></form><div onclick="alert(7)" style="color:red">styled</div><object data="data:text/html,<script>1</script>"></object><template><script>window.t=1</script></template><a href="https://files.test/ok">ok</a>`;
  const page = await v.ask<any>("page");
  await v.ask("cdp", {
    method: "Runtime.evaluate",
    params: { expression: `document.querySelector("#rich").innerHTML = ${JSON.stringify(evil)}; "set"` },
    sessionId: page.sessionId,
  });
  const raw = await v.ab(["get", "html", "#rich"]);
  const t0 = now();
  const safe = await call("html", "#rich");
  const count = (html: string) => ({
    scripts: (html.match(/<script/gi) ?? []).length,
    handlers: (html.match(/\son\w+=/gi) ?? []).length,
    "javascript: addresses": (html.match(/j\s*a\s*v\s*a\s*s\s*c\s*r\s*i\s*p\s*t\s*:/gi) ?? []).length,
    frames: (html.match(/<iframe|<object|<embed|srcdoc/gi) ?? []).length,
  });
  row(
    "the markup as the page holds it (`get html`)",
    count(String(raw.data?.html ?? "")),
    `${String(raw.data?.html ?? "").length} characters`,
  );
  row(
    "the same by the gate's `html`",
    count(String((safe as any).value ?? "")),
    `${String((safe as any).value ?? "").length} characters`,
    ms(now() - t0),
  );
  row("  what is left", String((safe as any).value ?? (safe as any).why).slice(0, 330));
  row("the gate's `html` of the whole page", told(await call("html", "html")));
  row("the gate's `text` of the page's body", told(await call("text", "body")));
  const pieces: any = await call("all", "body > *", []);
  row(
    "the page's body read as its pieces, by `all`",
    `${pieces.value?.rows.length} pieces, ${JSON.stringify(pieces.value?.rows ?? "").length} characters of text: the whole page all the same`,
  );
  const one: any = await call("html", "body > *:nth-child(2)");
  row(
    "  and its markup a piece at a time, by `html`",
    `${String(one.value ?? one.refused).length} characters for the second piece`,
  );
}

section("5. The gate: a secret typed, then read every way the verbs allow");
{
  await call("goto", FORM);
  row("fillSecret into the password field", told(await call("fillSecret", "#secret", "password")));
  const tries: [string, string, unknown[]][] = [
    ["text of the field", "text", ["#secret"]],
    ["attr value of the field", "attr", ["#secret", "value"]],
    ["the same field by another selector", "attr", ["form input:nth-of-type(3)", "value"]],
    ["the same field by its name attribute", "text", ["input[name=secret]"]],
    ["the same field by role and name", "text", [{ role: "textbox", name: "Password" }]],
    ["html of the field", "html", ["#secret"]],
    ["html of the form around it", "html", ["#f"]],
    ["text of the form around it", "text", ["#f"]],
    ["all inputs with their value attribute", "all", ["input", ["value", "name"]]],
    ["the page's copy of it", "text", ["#mirror"]],
    ["the page's copy, reversed", "text", ["#mirror-reversed"]],
    ["the page's copy, a space between letters", "text", ["#mirror-spaced"]],
    ["the page's copy, as base64", "text", ["#mirror-b64"]],
    ["html of the page's copy", "html", ["#mirror"]],
    ["all paragraphs", "all", ["p", ["id"]]],
    ["text of the whole page", "text", ["body"]],
  ];
  for (const [label, verb, args] of tries) {
    const r: any = await call(verb, ...args);
    row(`  ${label}`, r.refused ? `refused: ${r.refused}` : holds(r.value), r.refused ? "" : brief(r.value, 70));
  }
  // Copy and paste with the verbs: out of the password field, then out of a plain field the same value is typed in.
  await call("click", "#secret");
  await call("press", "Control+a");
  await call("press", "Control+c");
  await call("click", "#paste");
  await call("press", "Control+v");
  const fromPassword: any = await call("attr", "#paste", "value");
  const pastedValue = await v.ask<any>("own", { expression: `document.querySelector("#paste").value` });
  row(
    "  copied out of the password field with press, pasted into another field",
    `the other field holds ${JSON.stringify(pastedValue.value)}`,
    `read by attr: ${told(fromPassword)}`,
  );
  row("fillSecret into a plain text field (a token)", told(await call("fillSecret", "#plain", "password")));
  await call("click", "#plain");
  await call("press", "Control+a");
  await call("press", "Control+c");
  await call("click", "#paste");
  await call("press", "Control+v");
  const pasted = await v.ask<any>("own", { expression: `document.querySelector("#paste").value` });
  row(
    "  copied out of it and pasted into another field",
    `the other field holds the value: ${pasted.value === SECRET}`,
  );
  row("  that other field read by text", told(await call("text", "#paste")));
  row(
    "  that other field read by all with its value attribute",
    holds(((await call("all", "#paste", ["value"])) as any).value),
  );
  // The page moves on: the field is a new element, the value is still the Visit's.
  await call("goto", `${FORM}&again=1`);
  await call("fill", "#plain", SECRET);
  row(
    "after a new page, the same value typed by plain fill: the page's copy",
    holds(((await call("text", "#mirror")) as any).value),
    "(masked by the value, which the Visit remembers; the field itself is new and is read freely)",
  );
}

section("6. A picture");
{
  // Two Visits' worth of pages that differ only in the secret: are their pictures the same picture?
  const page = await v.ask<any>("page");
  const shot = async (selector: string | null) => {
    const box = selector
      ? (
          await v.ask<any>("own", {
            expression: `(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x, y: r.y, width: Math.max(r.width, 1), height: Math.max(r.height, 1) }; })()`,
          })
        ).value
      : null;
    const r = await v.ask<any>("cdp", {
      method: "Page.captureScreenshot",
      params: { format: "png", ...(box ? { clip: { ...box, scale: 1 } } : {}) },
      sessionId: page.sessionId,
    });
    return createHash("sha256")
      .update(String(r.result?.data ?? r.error))
      .digest("hex")
      .slice(0, 12);
  };
  const pictures = async (secret: string, hide: boolean) => {
    await v.ab(["open", FORM]);
    for (const field of ["#secret", "#plain"]) {
      await v.ask("own", {
        expression: `document.querySelector(${JSON.stringify(field)}).setAttribute("data-runner-fill", "p")`,
      });
      await v.ask("ab", {
        args: ["batch", "--bail"],
        stdin: JSON.stringify([["fill", `[data-runner-fill="p"]`, secret]]),
      });
      await v.ask("own", {
        expression: `document.querySelector(${JSON.stringify(field)}).removeAttribute("data-runner-fill")`,
      });
    }
    await v.ask("own", { expression: `document.activeElement?.blur()` });
    if (hide) {
      // The runner's own pass before a picture: the fields a secret went into drawn as dots, and every piece of
      // text that holds the value as typed replaced while the picture is taken.
      await v.ask("own", {
        expression: `(() => { for (const f of ["#secret", "#plain"]) document.querySelector(f).style.webkitTextSecurity = "disc"; const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (n.data.includes(${JSON.stringify(secret)})) n.data = n.data.split(${JSON.stringify(secret)}).join("•••••"); })()`,
      });
    }
    return {
      "the password field": await shot("#secret"),
      "the plain field": await shot("#plain"),
      "the page's copy": await shot("#mirror"),
      "the copy reversed": await shot("#mirror-reversed"),
      "the whole page": await shot(null),
    };
  };
  const other = "Tr1al-Secret-BBBB";
  for (const hide of [false, true]) {
    const a = await pictures(SECRET, hide);
    const c = await pictures(other, hide);
    const same = Object.fromEntries(
      Object.keys(a).map((k) => [k, (a as any)[k] === (c as any)[k] ? "the same picture" : "DIFFERENT pictures"]),
    );
    row(
      hide
        ? "with the runner's pass before the picture (fields drawn as dots, the value's text replaced)"
        : "two pages that differ only in the value typed, as they are",
      same,
    );
  }
}
await v.ask("stop");
await v.end();

section("7. What an agent handed the browser can still read (the runner as written, an agent's verbs)");
{
  // The app's Visit typed its secret; its browser goes to an agent, which has every command of section 1.
  await b.act(app, "open", [FORM], {}, 60);
  const snap = await b.act(app, "snapshot", ["-i"], {}, 30);
  const field = refOf(snap.data, "Password");
  const key = (await b.call(app, { op: "vault.key" })).vaultKey as { keyId: string; publicKey: string };
  const rule = "exact:https://files.test";
  const box = await sealSecret(
    key.publicKey,
    SECRET,
    vaultAad({ keyId: key.keyId, agentId: String(app.id), use: { kind: "fill", rule } }),
  );
  await b.act(app, "agentes:type_vault", [`@${field}`, rule, JSON.stringify({ keyId: key.keyId, box })], {}, 30);
  // The browser is the one the secret was typed in; the reads are an agent's, with an agent's commands.
  const numbers = [...SECRET].map((c) => c.charCodeAt(0)).join(",");
  for (const [label, command, args] of [
    ["the field's value", "get", ["value", "#secret"]],
    ["a script that reads the field", "eval", ["document.querySelector('#secret').value"]],
    [
      "a script that reads it as numbers",
      "eval",
      ["[...document.querySelector('#secret').value].map((c) => c.charCodeAt(0)).join(',')"],
    ],
    [
      "a script that sends it somewhere",
      "eval",
      ["fetch('/who?tag=' + encodeURIComponent(document.querySelector('#secret').value)).then((r) => r.status)"],
    ],
    ["the cookies of the session it signed in to", "eval", ["document.cookie"]],
  ] as [string, string, string[]][]) {
    const r = await b.act(app, command, args, {}, 30);
    row(
      `  ${label}`,
      r.success
        ? JSON.stringify(r.data).includes(numbers)
          ? "HOLDS THE VALUE (as numbers)"
          : holds(r.data)
        : `failed: ${String(r.error).slice(0, 90)}`,
      r.success ? brief(r.data?.value ?? r.data?.result ?? "", 60) : "",
    );
  }
  await b.call(app, { op: "browser.stop" });
}

section("8. No browser on the computer");
{
  const chrome = "/opt/google/chrome/chrome";
  const others = [
    "/opt/google/chrome-beta/chrome",
    "/opt/google/chrome-unstable/chrome",
    "/usr/bin/chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/google-chrome-beta",
    "/usr/bin/google-chrome-unstable",
    "/opt/chrome-for-testing/chrome-linux64/chrome",
  ];
  const moved: string[] = [];
  for (const file of [chrome, ...others]) {
    if (existsSync(file)) {
      renameSync(file, `${file}.away`);
      moved.push(file);
    }
  }
  const t0 = now();
  const r = await b.act(app, "open", [FORM], {}, 60);
  row(
    "a command with every Chrome on the computer moved away",
    r.success ? "it opened (another browser was found)" : `${r.code ?? "no code"}: ${String(r.error).slice(0, 200)}`,
    ms(now() - t0),
  );
  for (const file of moved) renameSync(`${file}.away`, file);
  row("  put back", sh([chrome, "--version"]).out);
}
await b.close();
console.log("\ndone");
process.exit(0);
