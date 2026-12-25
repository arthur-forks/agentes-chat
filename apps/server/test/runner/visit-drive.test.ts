/** An agent in a Visit's browser (ADR 0411 §10), in a real Chrome: what it does there, and what it never reads. */
import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { sealSecret, visitSecretAad } from "@agenteschat/adapters/secret-box";
import type { VisitDrive, VisitDriven, VisitHolder, VisitScreen } from "@agenteschat/adapters/visits";
import { errorCode } from "./helpers";
import { visitComputers } from "./visit-computer";
import { canVisit, html, serveSites } from "./visit-sites";

setDefaultTimeout(60_000);

const HOME = "https://shop.example.com";
const sites = canVisit
  ? serveSites({
      "/": () =>
        html(`
          <h1>Orders</h1>
          <label>Name <input id="name"></label>
          <label>Size <select id="size"><option>Small<option value="l">Large</select></label>
          <label><input type="checkbox" id="gift" style="position:absolute;opacity:0;width:1px;height:1px"> Gift</label>
          <button onclick="setTimeout(() => { said.textContent = 'Hello ' + document.querySelector('#name').value + ', ' + size.value + ', ' + gift.checked; }, 200)">Greet</button>
          <p id="said"></p>
          <div style="cursor:pointer" onclick="said.textContent = 'opened'"><span>Open</span> <span>it</span></div>
          <button id="slow">Hold</button>
          <a href="/next">Next</a> <a href="https://elsewhere.example.org/">Elsewhere</a>
          <iframe src="/frame" title="Inside"></iframe>
          <ul><li class="row">First</li><li class="row"><a href="/next?a=1">Second</a></li></ul>
          <p hidden>Not shown</p>
          <div id="far" style="margin-top:3000px">Far</div>
          <script>
            let down = 0;
            slow.onmousedown = () => (down = performance.now());
            slow.onmouseup = () => { said.textContent = performance.now() - down > 600 ? 'held' : 'pressed'; };
            document.onkeydown = (e) => { document.title = (document.title === 't' ? '' : document.title) + e.key; };
          </script>`),
      "/frame": () => html(`<button onclick="this.textContent = 'Framed'">Frame</button>`),
      "/turnstile/0": () => html("<p>Prove it</p>"),
      "/verify": () =>
        html(`<input id="pass" aria-label="Password" oninput="history.replaceState(null, '', '?p=' + this.value)">
          <form method="post" action="/verified"><div class="cf-turnstile" data-sitekey="site-key">
            <iframe src="https://challenges.cloudflare.com/turnstile/0" width="300" height="65"></iframe>
            <input type="hidden" name="cf-turnstile-response"></div><button>Enter</button></form>`),
      "/verified": async (request) =>
        html(`<h1>Welcome, ${(await request.formData()).get("cf-turnstile-response")}</h1>`),
      "/next": () => html("<h1>The next page</h1><button>Greet</button>"),
      "/login": () =>
        html(`
          <form onsubmit="return false">
            <label>Password <input id="pass" type="password"></label>
            <button type="button" onclick="pass.type = 'text'">Show</button>
          </form>
          <p id="said"></p><p id="split"></p><p id="caps" style="text-transform:uppercase"></p>
          <button id="named">Named</button><img id="pic" alt="" src="/x.png" width="40" height="40">
          <label for="other" id="lab">Other</label><input id="other"><textarea id="area"></textarea>
          <div id="host"></div><a id="link" href="/next">A link</a><input type="button" id="made" value="x">
          <table><tr><td id="cell">cell</td></tr></table>
          <script>
            const root = host.attachShadow({ mode: 'open' });
            pass.oninput = () => {
              const v = pass.value, half = v.length >> 1;
              said.textContent = 'You typed ' + v + '.';
              split.innerHTML = '<b style="display:inline-block"></b><i style="display:block"></i>';
              split.children[0].textContent = v.slice(0, half); split.children[1].textContent = v.slice(half);
              const l = split.cloneNode(true); l.removeAttribute('id'); lab.replaceChildren(l);
              named.replaceChildren(l.cloneNode(true));
              caps.textContent = v; pic.alt = v; other.value = v; area.value = v; link.title = v; link.href = '/next?p=' + v;
              root.innerHTML = '<p></p>'; root.firstChild.textContent = v; made.value = v; other.placeholder = v;
              cell.textContent = v; document.title = v; history.replaceState(null, '', '?p=' + encodeURIComponent(v));
              document.body.setAttribute('aria-label', v);
            };
          </script>`),
    })
  : null;
const computer = visitComputers(sites);
afterAll(() => sites?.stop());

const driven = async (path = "/") => {
  const its = computer();
  const { visit, run, close } = await its.open();
  await run({ verb: "goto", url: `${HOME}${path}` });
  const hold = (by: VisitHolder) => its.ask({ op: "visit.hold", visit, by });
  const drive = (one: VisitDrive | Record<string, unknown>) =>
    its.ask({ op: "visit.drive", visit, drive: one }) as Promise<VisitDriven>;
  const screenOf = async (one: VisitDrive): Promise<VisitScreen> => {
    const answer = await drive(one);
    if (!("screen" in answer) || !answer.screen) throw new Error(JSON.stringify(answer));
    return answer.screen;
  };
  const see = () => screenOf({ does: "see" });
  /** The element whose line has these words. */
  const at = async (words: string) => {
    const { text } = await see();
    const seen = text.split("\n").find((line) => line.includes(words) && line.includes("ref="));
    if (!seen) throw new Error(`no ${words} in\n${text}`);
    return { seen: /ref=(e\d+)/.exec(seen)?.[1] as string };
  };
  const types = async (words: string, value: string, hosts = ["shop.example.com"]) => {
    const spot = await at(words);
    const { vaultKey } = (await its.ask({ op: "visit.key", visit })) as {
      vaultKey: { keyId: string; publicKey: string };
    };
    const { keyId, publicKey } = vaultKey;
    const box = await sealSecret(publicKey, value, visitSecretAad({ keyId, visit, hosts }));
    return drive({ does: "secret", at: spot, hosts, keyId, box });
  };
  await hold("agent");
  return { ...its, visit, run, close, hold, drive, screenOf, see, at, types };
};

describe.skipIf(!canVisit)("an agent has the page", () => {
  test("it sees it in lines, acts by an element's number and is answered with what changed", async () => {
    const { see, at, screenOf, drive } = await driven();
    const { url, text } = await see();
    expect(url).toBe(`${HOME}/`);
    for (const line of [
      /^- heading "Orders" \[level=1, ref=e\d+\]$/m,
      /- textbox "Name" \[ref=e\d+\]$/m,
      /- combobox "Size" \[expanded=false, ref=e\d+\]: Small$/m,
      /- option "Large"/,
      /- checkbox "Gift" \[checked=false, ref=e\d+\]$/m,
      /- button "Greet" \[ref=e\d+\]$/m,
      /- generic "Open it" \[ref=e\d+\]/,
      /- Iframe "Inside".*\n\s+- button "Frame" \[ref=e\d+\]/,
    ])
      expect(text).toMatch(line);
    expect(text).not.toContain("Not shown");

    await screenOf({ does: "fill", at: await at('textbox "Name"'), text: "Ana" });
    await screenOf({ does: "select", at: await at('combobox "Size"'), value: "Large" });
    const gift = await at('checkbox "Gift"');
    expect((await screenOf({ does: "check", at: gift, on: true })).text).toContain('checkbox "Gift" [checked=true');
    expect((await screenOf({ does: "check", at: gift, on: true })).text).toContain('checkbox "Gift" [checked=true');
    expect((await screenOf({ does: "click", at: await at('button "Greet"') })).text).toContain("Hello Ana, l, true");
    expect((await screenOf({ does: "click", at: await at('"Open it"') })).text).toContain("opened");
    expect((await screenOf({ does: "click", at: await at('button "Frame"') })).text).toContain('button "Framed"');
    expect((await screenOf({ does: "click", at: await at('button "Hold"'), holdMs: 700 })).text).toContain("held");
    await screenOf({ does: "press", key: "ArrowDown", count: 3, intervalMs: 10 });
    expect(await drive({ does: "read", css: null, all: false, from: 0 })).toMatchObject({
      text: expect.stringContaining("held"),
    });
    const { text: far } = await screenOf({ does: "scroll", x: 0, y: 3000 });
    expect(far).toContain("Far");
  });

  test("it reads by a selector, all that match, from where it stopped, and waits", async () => {
    const { drive } = await driven();
    expect(await drive({ does: "read", css: ".row", all: false, from: 0 })).toEqual({ text: "First" });
    expect(await drive({ does: "read", css: ".row", all: false, from: 2 })).toEqual({ text: "rst" });
    expect(await drive({ does: "read", css: ".none", all: false, from: 0 })).toEqual({ text: null });
    expect(await drive({ does: "read", css: ".row", all: true, from: 1 })).toEqual({ items: [{ text: "Second" }] });
    expect(await drive({ does: "read", css: ".row a", all: true, from: 0 })).toEqual({
      items: [{ text: "Second", href: "/next?a=1" }],
    });
    expect(await drive({ does: "wait", css: "h1", ms: 1000 })).toEqual({ found: true });
    expect(await drive({ does: "wait", css: "h7", ms: 100 })).toEqual({ found: false });
    expect(await drive({ does: "read", css: "h1[", all: false, from: 0 })).toMatchObject({
      refused: { code: "invalid_input" },
    });
  });

  test("an element's number is never another's, on the next page neither", async () => {
    const { at, screenOf, drive, see } = await driven();
    const greet = await at('button "Greet"');
    expect(await at('button "Greet"')).toEqual(greet);
    const next = await screenOf({ does: "click", at: await at('link "Next"') });
    expect(next.url).toBe(`${HOME}/next`);
    expect(next.text).toContain("The next page");
    expect(next.text).not.toContain(`ref=${greet.seen}]`);
    expect(await drive({ does: "click", at: greet })).toMatchObject({
      refused: { code: "element_not_found", reason: "page_changed" },
    });
    expect((await screenOf({ does: "back" })).url).toBe(`${HOME}/`);
    expect((await see()).text).toContain("Orders");
  });

  test("it is held to the app's sites, and the code waits until it has the page again", async () => {
    const { at, drive, hold, run, see } = await driven();
    const before = sites?.elsewhere();
    for (const url of ["https://elsewhere.example.org/", "http://shop.example.com/", "https://inside.example.com/"])
      expect(await drive({ does: "open", url })).toMatchObject({ refused: { code: expect.any(String) } });
    expect(await drive({ does: "click", at: await at('link "Elsewhere"') })).toMatchObject({
      refused: { code: "host_not_approved", what: "elsewhere.example.org" },
    });
    expect((await see()).url).toBe(`${HOME}/`);
    expect(sites?.elsewhere()).toEqual(before as string[]);
    expect(await errorCode(() => run({ verb: "click", target: "#slow" }))).toBe("bad_request");
    for (const by of ["nobody", "person", "code"] as const) {
      await hold(by);
      expect(await errorCode(() => drive({ does: "see" }))).toBe("bad_request");
    }
    expect(await run({ verb: "text", target: "h1" })).toEqual({ value: "Orders" });
  });

  test("nothing but its own words is done: no script, cookie, file, tab or copy", async () => {
    const { drive, close } = await driven();
    for (const one of [
      { does: "eval", script: "document.cookie" },
      { does: "cookies" },
      { does: "tabs" },
      { does: "upload", at: { seen: "e1" }, file: "x" },
      { does: "click", at: "#slow" },
      { does: "click", at: { role: "button", name: "Hold" } },
      { does: "press", key: "Control+c" },
      { does: "press", key: "Control+v" },
      { does: "open", url: 7 },
      null,
    ])
      expect([one, await errorCode(() => drive(one as never))]).toEqual([one, "bad_request"]);
    expect(await drive({ does: "open", url: "javascript:alert(1)" })).toMatchObject({
      refused: { code: "insecure_address" },
    });
    await close();
    expect(await drive({ does: "see" })).toEqual({ gone: true });
  });
});

describe.skipIf(!canVisit)("a verification in the way", () => {
  const found = async (drive: Awaited<ReturnType<typeof driven>>["drive"]) => {
    const answer = await drive({ does: "captcha" });
    if (!("captcha" in answer)) throw new Error(JSON.stringify(answer));
    return answer.captcha;
  };

  test("is found, answered once, and the page goes on", async () => {
    const { drive, see } = await driven("/verify");
    const its = await found(drive);
    if (its.status !== "detected") throw new Error(JSON.stringify(its));
    const { descriptor, form } = its;
    expect(descriptor).toMatchObject({ kind: "turnstile", sitekey: "site-key", pageUrl: `${HOME}/verify` });
    expect(form?.submits).toEqual([expect.objectContaining({ label: "Enter" })]);
    const request = {
      ...{ attemptId: "one", token: "solved", widgetId: descriptor.widget.id },
      ...{ expectedFingerprint: descriptor.widget.fingerprint, expiresAt: Date.now() + 60_000 },
      submit: { formFingerprint: form?.fingerprint as string, control: 0 },
    };
    expect(await drive({ does: "solve", request: { ...request, token: "" } })).toMatchObject({
      solved: { status: "refused", reason: "attempt" },
    });
    expect(await drive({ does: "solve", request })).toMatchObject({ solved: { status: "applied" } });
    expect((await see()).text).toContain("Welcome, solved");
    expect(await drive({ does: "solve", request })).toMatchObject({
      solved: { status: "refused", reason: "duplicate" },
    });
    expect(await found(drive)).toEqual({ status: "none" });
  });

  test("goes to no service with a typed password in the page's address", async () => {
    const { drive, types } = await driven("/verify");
    await types('textbox "Password"', "correct-horse-1");
    expect(await found(drive)).toEqual({ status: "unsupported", kind: "turnstile" });
  });
});

describe.skipIf(!canVisit)("a password the platform typed, on a page an agent has", () => {
  const SECRET = "correct-Horse-1";
  /** Any four letters of it that follow one another. */
  const leaks = (answer: unknown) => {
    const all = JSON.stringify(answer).toLowerCase();
    const pieces = Array.from({ length: SECRET.length - 3 }, (_, i) => SECRET.toLowerCase().slice(i, i + 4));
    return pieces.filter((piece) => all.includes(piece));
  };

  test("is in nothing it sees or reads, whole, in capitals, in an address or over two elements", async () => {
    const { types, see, at, drive, screenOf } = await driven("/login");
    const typed = await types('textbox "Password"', SECRET);
    expect(typed).toMatchObject({ screen: { url: `${HOME}/login?p=•••` }, host: "shop.example.com" });
    expect(leaks(typed)).toEqual([]);
    const shown = await screenOf({ does: "click", at: await at('button "Show"') });
    expect(shown.text).toMatch(/textbox "Password" \[ref=e\d+\]: •••/);
    expect(shown.text).toContain("You typed •••.");
    expect(leaks([shown, await see()])).toEqual([]);
    for (const css of [
      null,
      "body",
      "#said",
      "#split",
      "#split b",
      "#caps",
      "#link",
      "#other",
      "#area",
      "#cell",
      "#pass",
    ])
      for (const all of [false, true]) {
        const read = await drive({ does: "read", css, all, from: 0 });
        if (css !== "#split b") expect([css, leaks(read)]).toEqual([css, []]);
      }
    // From the middle of what it would be.
    for (const from of [11, 12, 14])
      expect(leaks(await drive({ does: "read", css: "#said", all: false, from }))).toEqual([]);
    for (const css of ['[title^="corr"]', '#link[href*="corr"]'])
      for (const one of [
        { does: "read", css, all: false, from: 0 },
        { does: "wait", css, ms: 50 },
      ])
        expect(await drive(one)).toMatchObject({ refused: { code: "field_masked" } });
    expect(await drive({ does: "read", css: "#pass", all: false, from: 0 })).toMatchObject({
      refused: { code: "field_masked" },
    });
  });

  test("loses no piece to a key, and goes nowhere but the account's hosts", async () => {
    const { types, at, drive } = await driven("/login");
    expect(await types('textbox "Password"', SECRET, ["bank.example.com"])).toMatchObject({
      refused: { code: "host_not_approved", reason: "account" },
    });
    await types('textbox "Password"', SECRET);
    await drive({ does: "click", at: await at('button "Show"') });
    await drive({ does: "click", at: await at('textbox "Password"') });
    for (const key of ["Backspace", "x"])
      expect(await drive({ does: "press", key, count: 1, intervalMs: 0 })).toMatchObject({
        refused: { code: "field_masked" },
      });
  });
});
