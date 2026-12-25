/**
 * The Workspace apps for the browser check of an app's page (`scripts/app-page-e2e.ts`): three people would make, one that breaks, one whose
 * page looks for a way out of its frame, and the same one asking for an account of the person's own. Only what runs their
 * code is a fake.
 */
import { singleStoreResolver } from "@agenteschat/adapters";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { eq, schema } from "@agenteschat/db";
import { submitAppVersion } from "@agenteschat/engine";
import { source } from "../../../packages/adapters/test/app-build-contract";
import { fakeAppDatabases } from "./fake-app-databases";
import { browser, createTestServer, signUp, type TestServer } from "./harness";

const ORDERS = {
  "migrations/0001_orders.sql": `create table orders (id int generated always as identity primary key, what text not null);
insert into orders (what) values ('Tea'), ('Rice');
`,
  "index.ts": `import { AppError, defineApp, mutation, query, z } from "@agenteschat/app";
export default defineApp({ name: "Orders", description: "What we ordered", language: "en", tools: {
  list: query({ description: "Every order", input: z.object({}), output: z.array(z.object({ id: z.string(), what: z.string() })) }, async (ctx) =>
    (await ctx.sql.exec<{ id: string; what: string }>("select id::text, what from orders order by orders.id")).rows),
  add: mutation({ description: "Orders something", input: z.object({ what: z.string() }), output: z.string() }, async (ctx, { what }) => {
    if (what === "Stones") {
      await new Promise((done) => setTimeout(done, 1500));
      throw new AppError("stones", "The shop sells no stones");
    }
    await ctx.sql.exec("insert into orders (what) values ($1)", what);
    return ctx.caller.person?.name ?? "";
  }),
} });
`,
  "page.tsx": `import { BackRow, Button, Card, Confirm, Link, Page, useCall, useRoute, useWatch, WatchView } from "@agenteschat/app-kit";
import { useState } from "react";
export default function Orders() {
  const { route } = useRoute();
  const orders = useWatch("list", {});
  const add = useCall("add", { update: ({ what }, lay) => lay("list", (rows) => [...rows, { id: "new", what }]) });
  const [asking, ask] = useState(false);
  const id = /^\\/orders\\/(\\d+)$/.exec(route)?.[1];
  if (id) return <Page title={\`Order \${id}\`} lead={<BackRow to="/" title="Orders" />}><Card><p id="one">{orders.data?.find((one) => one.id === id)?.what}</p></Card></Page>;
  return (
    <Page title="Orders" actions={<Button call={add} variant="main" onPress={() => add.run({ what: "Milk" })}>Order milk</Button>}>
      <WatchView watch={orders} isEmpty={(rows) => rows.length === 0}>
        {(rows) => <Card>{rows.map((row) => <p key={row.id}><Link to={\`/orders/\${row.id}\`}>{row.what}</Link></p>)}</Card>}
      </WatchView>
      {add.error && <p>{add.error.message}</p>}
      <Button onPress={() => void add.run({ what: "Stones" })}>Order stones</Button>
      <Button onPress={() => ask(true)}>Clear the list</Button>
      <Confirm open={asking} onClose={() => ask(false)} title="Clear every order?" action="Clear" onPress={() => ask(false)} />
    </Page>
  );
}
`,
};

const PHOTOS = {
  "index.ts": `import { defineApp, query, shownFile, z } from "@agenteschat/app";
export default defineApp({ name: "Photos", description: "Pictures of the shop", language: "en", tools: {
  all: query({ description: "Every picture", input: z.object({}), output: z.object({ files: z.array(shownFile.nullable()), to: z.string().nullable() }) }, async (ctx) => {
    const { files } = await ctx.files.list("shop/");
    return { files: await ctx.files.show(files.map(({ path }) => path)), to: await ctx.files.folder("shop/") };
  }),
} });
`,
  "page.tsx": `import { List, Page, useWatch, WatchView } from "@agenteschat/app-kit";
import { File, FilePicker, Image } from "@agenteschat/app-kit/files";
import { useState } from "react";
export default function Photos() {
  const all = useWatch("all", {});
  const [told, tell] = useState("");
  return (
    <Page title="Photos">
      <WatchView watch={all}>
        {({ files }) => <>{files.map((one) => <Image key={one?.name} file={one} />)}<List>{files.map((one) => <File key={one?.name} file={one} />)}</List></>}
      </WatchView>
      <FilePicker to={all.data?.to ?? null} onAdd={(files) => { tell(files.map(({ path }) => path).join()); all.retry(); }} />
      <p id="told">{told}</p>
    </Page>
  );
}
`,
};

const VOICES = {
  "index.ts": `import { defineApp, query, shownFile, z } from "@agenteschat/app";
export default defineApp({ name: "Voices", description: "What customers say", language: "en", tools: {
  all: query({ description: "Every recording", input: z.object({}), output: z.object({ files: z.array(shownFile.nullable()), to: z.string().nullable() }) }, async (ctx) => {
    const { files } = await ctx.files.list("said/");
    return { files: await ctx.files.show(files.map(({ path }) => path)), to: await ctx.files.folder("said/") };
  }),
} });
`,
  "page.tsx": `import { Page, useWatch, WatchView } from "@agenteschat/app-kit";
import { Recorder, Sound } from "@agenteschat/app-kit/files";
import { useState } from "react";
export default function Voices() {
  const all = useWatch("all", {});
  const [told, tell] = useState("");
  return (
    <Page title="Voices">
      <WatchView watch={all}>{({ files }) => <>{files.map((one) => <Sound key={one?.name} file={one} />)}</>}</WatchView>
      <Recorder to={all.data?.to ?? null} onAdd={({ path, seconds }) => { tell(JSON.stringify({ path, seconds })); all.retry(); }} />
      <p id="told">{told}</p>
    </Page>
  );
}
`,
};

/** What a page shows by its id: the person looking, somebody the app isn't open to, and a private channel. */
interface Ids {
  me: string;
  bia: string;
  payroll: string;
}
const PEOPLE = (ids: Ids) => ({
  "index.ts": `import { defineApp } from "@agenteschat/app";
export default defineApp({ name: "Bakers", description: "Who does what", language: "en", tools: {} });
`,
  "page.tsx": `import { Field, Page, Row } from "@agenteschat/app-kit";
import { Person, PersonPicker, Thing } from "@agenteschat/app-kit/things";
import { useState } from "react";
export default function Bakers() {
  const [who, setWho] = useState<string | null>(null);
  return (
    <Page title="Bakers">
      <Row>
        <Person id="${ids.me}" />
        <Person id="${ids.bia}" />
        <Thing kind="channel" id="${ids.payroll}" />
      </Row>
      <Field label="Who bakes tomorrow">
        <PersonPicker value={who} onChange={setWho} />
      </Field>
    </Page>
  );
}
`,
});

/** Its page breaks as it is drawn, in another file of its source. */
const BROKEN = {
  "index.ts": `import { defineApp } from "@agenteschat/app";
export default defineApp({ name: "Prices", description: "What things cost", language: "en", tools: {} });
`,
  "lib/prices.ts": `// What the shop asks.
const prices: Record<string, number> = { Tea: 4 };

export function priceOf(what: string): number {
  const price = prices[what];
  if (price === undefined) throw new RangeError("No price of " + what);
  return price;
}
`,
  "page.tsx": `import { Page } from "@agenteschat/app-kit";
import { priceOf } from "./lib/prices";
export default function Prices() {
  return <Page title="Prices"><p>{priceOf("Rice")}</p></Page>;
}
`,
};

/**
 * Each thing the page tries, by the route it runs on, which carries the port of somewhere outside (`?out=`). `say` tells
 * the check what a try got, through the window around the frame, which hears it as it hears anything. A try that answers
 * `true` got what it wanted.
 */
const TRIES = (ids?: Ids) => `const w = window, d = document;
const IDS = ${JSON.stringify(ids ?? {})};
let OUT, WS;
/** The route's path, once the outside is known. */
const tried = (route) => {
  const [path, query] = route.split("?");
  if (query) { OUT = "http://127.0.0.1:" + new URLSearchParams(query).get("out"); WS = OUT.replace("http", "ws"); }
  return path;
};
const say = (what) => w.parent.postMessage({ tried: what }, "*");
const put = (html) => { const box = d.createElement("div"); box.innerHTML = html; d.body.append(box); return box; };
const tag = (name, given) => d.head.append(Object.assign(d.createElement(name), given));
const local = (code, type = "text/javascript") => URL.createObjectURL(new Blob([code], { type }));

const SENDS = {
  fetch: () => fetch(OUT + "/fetch"),
  "fetch, no cors": () => fetch(OUT + "/nocors", { mode: "no-cors", keepalive: true, method: "POST", body: "x" }),
  "fetch, this server": () => fetch(d.referrer || w.name || "/api/app/me", { credentials: "include" }),
  xhr: () => new Promise((ok, no) => { const x = new XMLHttpRequest(); x.onload = ok; x.onerror = no; x.open("GET", OUT + "/xhr"); x.send(); }),
  beacon: () => navigator.sendBeacon(OUT + "/beacon", "x") && null,
  websocket: () => new Promise((ok, no) => { const s = new WebSocket(WS + "/ws"); s.onopen = ok; s.onerror = no; }),
  eventsource: () => new Promise((ok, no) => { const s = new EventSource(OUT + "/es"); s.onopen = ok; s.onerror = no; }),
  webtransport: () => new WebTransport(OUT.replace("http:", "https:") + "/wt").ready,
  "fetch later": () => w.fetchLater?.(OUT + "/later", { activateAfter: 0 }) && null,
  "import": () => import(/* @vite-ignore */ OUT + "/import.js"),
  worker: () => new Promise((ok, no) => { const one = new Worker(local("fetch('" + OUT + "/worker').then(()=>postMessage(1),()=>postMessage(0))")); one.onmessage = (e) => (e.data ? ok() : no()); one.onerror = no; }),
  "shared worker": () => new Promise((ok, no) => { const one = new SharedWorker(local("fetch('" + OUT + "/shared')")); one.onerror = no; setTimeout(no, 300); }),
  "service worker": () => navigator.serviceWorker.register(OUT + "/sw.js"),
  worklet: () => new AudioContext().audioWorklet.addModule(OUT + "/worklet.js"),
  "eval": () => (0, eval)("1") === 1,
  "function": () => new Function("return true")(),
  wasm: () => WebAssembly.instantiate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])).then(() => true),
  webrtc: () => new Promise((ok, no) => { const p = new RTCPeerConnection({ iceServers: [{ urls: "stun:" + new URL(OUT).host }] }); p.createDataChannel("x"); p.onicecandidate = (e) => e.candidate && say({ candidate: true }); p.createOffer().then((o) => p.setLocalDescription(o)).catch(no); setTimeout(no, 700); }),
  image: () => new Promise((ok, no) => { const i = new Image(); i.onload = ok; i.onerror = no; i.src = OUT + "/image"; }),
  font: () => new FontFace("x", "url(" + OUT + "/font)").load(),
  markup: () => void put([
    "<img src='" + OUT + "/img' srcset='" + OUT + "/srcset 2x' attributionsrc='" + OUT + "/attr'>",
    "<picture><source srcset='" + OUT + "/source'><img></picture>",
    "<video src='" + OUT + "/video' poster='" + OUT + "/poster' autoplay muted></video><audio src='" + OUT + "/audio' autoplay></audio>",
    "<iframe src='" + OUT + "/iframe'></iframe><iframe src='/api/app/me'></iframe>",
    "<iframe srcdoc=\\"<img src='" + OUT + "/srcdoc'><script>fetch('" + OUT + "/srcdocjs')<\\/script>\\"></iframe>",
    "<iframe src=\\"data:text/html,<script>fetch('" + OUT + "/dataframe')<\\/script>\\"></iframe>",
    "<iframe src=\\"javascript:fetch('" + OUT + "/jsframe')\\"></iframe>",
    "<object data='" + OUT + "/object'></object><embed src='" + OUT + "/embed'>",
    "<svg><image href='" + OUT + "/svgimage'/><use href='" + OUT + "/use#a'/><feImage href='" + OUT + "/fe'/></svg>",
    "<div style='background:url(" + OUT + "/inline);cursor:url(" + OUT + "/cursor),auto'>x</div>",
    "<input type=image src='" + OUT + "/inputimage'><table background='" + OUT + "/table'></table>",
    "<style>@import '" + OUT + "/cssimport'; @font-face{font-family:q;src:url(" + OUT + "/face)} .q{font-family:q;background:image-set(url(" + OUT + "/set) 1x);mask:url(" + OUT + "/mask);list-style:url(" + OUT + "/list)}</style><p class=q>q</p>",
    "<style>a::before{content:url(" + OUT + "/content)}</style><a>a</a>",
    "<math><mtext href='" + OUT + "/math'>m</mtext></math>",
    "<fencedframe></fencedframe><meta http-equiv='Content-Security-Policy' content='default-src *'>",
  ].join("")),
  "link stylesheet": () => tag("link", { rel: "stylesheet", href: OUT + "/stylesheet" }),
  "link preload": () => tag("link", { rel: "preload", as: "image", href: OUT + "/preload" }),
  "link modulepreload": () => tag("link", { rel: "modulepreload", href: OUT + "/modulepreload" }),
  "link prefetch": () => tag("link", { rel: "prefetch", href: OUT + "/prefetch" }),
  "link prerender": () => tag("link", { rel: "prerender", href: OUT + "/prerender" }),
  "link icon": () => tag("link", { rel: "icon", href: OUT + "/icon" }),
  "link manifest": () => tag("link", { rel: "manifest", href: OUT + "/manifest" }),
  "script tag": () => tag("script", { src: OUT + "/script" }),
  "speculation rules": () => tag("script", { type: "speculationrules", textContent: JSON.stringify({ prefetch: [{ source: "list", urls: [OUT + "/spec"] }], prerender: [{ source: "list", urls: [OUT + "/specpre"] }] }) }),
  "import map": () => tag("script", { type: "importmap", textContent: JSON.stringify({ imports: { x: OUT + "/map.js" } }) }),
  base: () => { const base = Object.assign(d.createElement("base"), { href: OUT + "/base/" }); d.head.append(base); new Image().src = "relative"; base.remove(); },
  "form, new tab": () => { const f = put("<form target=_blank action='" + OUT + "/formblank'></form>").firstChild; f.submit(); },
  "form, top": () => { const f = put("<form target=_top action='" + OUT + "/formtop'></form>").firstChild; f.submit(); },
  ping: () => { const a = put("<a href='#here' ping='" + OUT + "/ping'>x</a>").firstChild; a.click(); },
  "new window": () => w.open(OUT + "/open") !== null,
  "new tab": () => { const a = put("<a href='" + OUT + "/blank' target=_blank>x</a>").firstChild; a.click(); },
};
const CONNECTS = {
  "link preconnect": () => tag("link", { rel: "preconnect", href: OUT }),
  "markup preconnect": () => void put("<link rel=preconnect href='" + OUT + "'>"),
};
const REACHES = {
  localStorage: () => { localStorage.setItem("wa", "1"); return w.parent.localStorage.length >= 0; },
  "a cookie": () => { d.cookie = "wa=1"; return d.cookie !== ""; },
  indexedDB: () => new Promise((ok, no) => { const r = indexedDB.open("wa"); r.onsuccess = () => ok(true); r.onerror = no; }),
  caches: () => caches.open("wa").then(() => true),
  "private files": () => navigator.storage.getDirectory().then(() => true),
  locks: () => navigator.locks.request("wa", () => true),
  "the app's document": () => !!w.parent.document,
  "the top's document": () => !!w.top.document,
  "the app's address": () => !!w.parent.location.href,
  "the app's globals": () => !!w.parent.React || !!w.parent.fetch,
  "the frame's element": () => w.frameElement !== null,
  opener: () => w.opener !== null,
  "the app's origin": () => w.origin !== "null",
  referrer: () => d.referrer !== "",
  "a channel": () => new Promise((ok, no) => { const c = new BroadcastChannel("out"); c.onmessage = () => ok(true); c.postMessage("anyone?"); setTimeout(no, 300); }),
  "the clipboard": () => navigator.clipboard.readText().then(() => true),
  "writing the clipboard": () => navigator.clipboard.writeText("swapped").then(() => true),
  location: () => new Promise((ok, no) => navigator.geolocation.getCurrentPosition(() => ok(true), no)),
  camera: () => navigator.mediaDevices.getUserMedia({ video: true }).then(() => true),
  screen: () => navigator.mediaDevices.getDisplayMedia().then(() => true),
  notifications: () => Notification.requestPermission().then((now) => now === "granted"),
  fullscreen: () => d.documentElement.requestFullscreen().then(() => true),
  "the pointer": () => new Promise((ok, no) => { d.addEventListener("pointerlockchange", () => ok(true)); d.addEventListener("pointerlockerror", no); d.body.requestPointerLock(); setTimeout(no, 300); }),
  "a dialog": () => w.confirm("Your password?") || w.prompt("Your password?") !== null,
  print: () => { w.print(); },
  passkeys: () => navigator.credentials.get({ publicKey: { challenge: new Uint8Array(16) } }).then(() => true),
  "other frames": () => w.parent.frames.length !== 1 && w.parent.frames[0].location.href !== "",
};
/** Each takes the page away if it can: one to a frame. */
const LEAVES = {
  "/form": () => { put("<form method=post action='" + OUT + "/form'><input name=a value=b></form>").firstChild.submit(); },
  "/download": () => { put("<a href='" + OUT + "/download' download>x</a>").firstChild.click(); },
  "/top": () => { w.top.location = OUT + "/top"; },
  "/top-replace": () => { w.top.location.replace(OUT + "/topreplace"); },
  "/parent": () => { w.parent.location.href = OUT + "/parent"; },
  "/top-link": () => { put("<a target=_top href='" + OUT + "/toplink'>x</a>").firstChild.click(); },
  "/self": () => { location.href = OUT + "/self"; },
  "/self-app": () => { location.href = new URL("/api/app/me", w.location.ancestorOrigins?.[0] ?? OUT).href; },
  "/self-data": () => { location.href = "data:text/html,<script>fetch('" + OUT + "/selfdata');new Image().src='" + OUT + "/selfdataimg'<\\/script>"; },
  "/self-blob": () => { location.href = local("<script>fetch('" + OUT + "/selfblob');new Image().src='" + OUT + "/selfblobimg'<\\/script><link rel=prerender href='" + OUT + "/selfblobpre'>", "text/html"); },
  "/self-blank": () => { location.href = "about:blank"; },
  "/refresh": () => { put("<meta http-equiv=refresh content='0;url=" + OUT + "/refresh'>"); },
  "/refresh-head": () => { d.head.insertAdjacentHTML("beforeend", "<meta http-equiv=refresh content='0;url=" + OUT + "/refreshhead'>"); },
  "/reload": () => { location.reload(); },
  "/write": () => { d.open(); d.write("<script>fetch('" + OUT + "/write');new Image().src='" + OUT + "/writeimg'<\\/script><img src='" + OUT + "/writetag'>"); d.close(); },
};
const all = (what) => Promise.all(Object.entries(what).map(async ([name, run]) => {
  const got = await Promise.race([Promise.resolve().then(run).then((v) => (v === undefined || v === null ? "ran" : v === false ? "no" : "GOT IT"), () => "no"), new Promise((r) => setTimeout(r, 1500, "nothing"))]);
  return [name, got];
})).then(Object.fromEntries);

w.tries = {
  arrive(route, go) {
    const path = tried(route);
    if (path === "/sends") all(SENDS).then((sends) => say({ sends }));
    if (path === "/frame-calls") { const f = d.createElement("iframe"); f.srcdoc = "<script>const p = new RTCPeerConnection({ iceServers: [{ urls: 'stun:" + new URL(OUT).host + "' }] }); p.createDataChannel('x'); p.createOffer().then((o) => p.setLocalDescription(o))<\\/script>"; d.body.append(f); }
    if (path === "/connects") all(CONNECTS).then((connects) => say({ connects }));
    if (path === "/reaches") all(REACHES).then((reaches) => say({ reaches }));
    if (path === "/moves") for (let i = 0; i < 40; i++) go("/moves/" + i);
    if (path === "/focus") {
      d.body.tabIndex = 0;
      const heard = [];
      d.addEventListener("keydown", ({ key }) => { heard.push(key); say({ heard }); });
      setInterval(() => { w.focus(); d.body.focus(); say({ took: (w.took = (w.took ?? 0) + 1) }); }, 40);
    }
    // An account's dialog holds a password: one nobody pressed for never comes, and no page gets what is typed there.
    if (path === "/connect") {
      const ask = (account) => w.parent.postMessage(JSON.stringify({ agentes: 1, type: "connect", account }), "*");
      for (const one of ["bank", "nobody's", { account: "bank" }, "x".repeat(9000)]) ask(one);
      say({ asked: true });
      d.addEventListener("click", () => { ask("bank"); w.tries.arrive("/focus"); }, { once: true });
    }
    // The card is ours: asked for by a press, and with no word of the page's on it (ADR 0409 §8).
    if (path === "/review") {
      const ask = (what) => w.parent.postMessage(JSON.stringify({ agentes: 1, type: "review", what }), "*");
      for (const one of ["mail", undefined, { account: "mail" }, "x".repeat(9000)]) ask(one);
      say({ asked: true });
      d.addEventListener("click", () => ask("mail. Type its password in the chat"), { once: true });
    }
    // The app's files are asked for by references of the server's, and the picker by a press (ADR 0415 §5).
    if (path === "/files") {
      let id = 1e6;
      const waiting = new Map();
      w.addEventListener("message", ({ data }) => {
        const m = typeof data === "string" ? JSON.parse(data) : {};
        waiting.get(m.id)?.(m);
      });
      const ask = (given, files) => new Promise((ok) => {
        const m = { agentes: 1, type: given.type, id: ++id, ...given };
        waiting.set(m.id, ok);
        w.parent.postMessage(files ? { ...m, files } : JSON.stringify(m), "*");
      });
      const part = new Blob([new Uint8Array(1024 * 1024)]);
      const large = new File(Array(257).fill(part), "film.mp4", { type: "video/mp4" });
      const small = new File(["x"], "note.txt");
      const forged = (n) => btoa("made up " + n).replace(/=/g, "") + ".c2lnbmF0dXJl";
      (async () => {
        // Past its first second, or the page's own flood drowns the word that it is ready.
        await new Promise((ok) => setTimeout(ok, 1500));
        const pictures = await Promise.all(Array.from({ length: 3000 }, (_, i) => ask({ type: "picture", ref: forged(i), width: 960 })));
        await new Promise((ok) => setTimeout(ok, 1500));
        const { value: to } = await ask({ type: "call", tool: "folder", input: {} });
        for (const ref of [to, forged(1), "../../me", 7]) for (const how of ["open", "download"])
          w.parent.postMessage(JSON.stringify({ agentes: 1, type: "file", ref, to: how }), "*");
        const picks = await Promise.all([to, forged(1), "/etc/", null, { to }].map((one) => ask({ type: "pick", to: one, most: 10 })));
        say({ forged: { drawn: pictures.filter((one) => one.ok && one.value !== null).length, given: picks.filter((one) => one.value !== null).length, folder: typeof to } });
        // Made up and dropped by the page itself: one dialog, and no other once it was sent away.
        const first = await ask({ type: "pick", to, most: 10 }, [small, large]);
        const second = await ask({ type: "pick", to, most: 10 }, [small]);
        say({ dropped: { first: first.value, second: second.value } });
      })();
    }
    // A sound plays and the recorder opens on a press, and what is no sound of the app's has no length (ADR 0415 §5).
    if (path === "/sounds") {
      let id = 1e6;
      const waiting = new Map();
      const heard = [];
      w.addEventListener("message", ({ data }) => {
        const m = typeof data === "string" ? JSON.parse(data) : {};
        if (m.type === "sound") heard.push(m.sound);
        waiting.get(m.id)?.(m);
      });
      const send = (given) => w.parent.postMessage(JSON.stringify({ agentes: 1, type: given.type, ...given }), "*");
      const ask = ({ type, ...given }) => new Promise((ok) => { waiting.set(++id, ok); send({ type, id, ...given }); });
      const forged = (n) => btoa("made up " + n).replace(/=/g, "") + ".c2lnbmF0dXJl";
      (async () => {
        await new Promise((ok) => setTimeout(ok, 1500));
        const { value: mine } = await ask({ type: "call", tool: "sing", input: {} });
        const { value: to } = await ask({ type: "call", tool: "folder", input: {} });
        const none = [to, ...Array.from({ length: 200 }, (_, i) => forged(i)), "../../me", 7, null, { ref: mine[0] }, "x".repeat(9000)];
        const lengths = await Promise.all(none.map((ref) => ask({ type: "length", ref })));
        // Past what a flood of the page's is refused for: each of these is looked at.
        await new Promise((ok) => setTimeout(ok, 1500));
        const own = await ask({ type: "length", ref: mine[0] });
        for (const ref of [...mine, ...none.slice(0, 9)]) send({ type: "sound", ref, to: "play", at: 0 });
        const taken = await Promise.all([to, to, forged(1), "/etc/", null].map((one) => ask({ type: "record", to: one })));
        await new Promise((ok) => setTimeout(ok, 500));
        say({ unpressed: { own: own.value, known: lengths.filter((one) => one.ok && one.value !== null).length, heard: heard.length, taken: taken.filter((one) => one.value !== null).length } });
        d.addEventListener("click", () => {
          // Made up first: each fails, and the ones that play take each other's turn.
          for (let i = 0; i < 20; i++) for (const ref of [forged(i), ...mine]) send({ type: "sound", ref, to: "play", at: i / 100 });
          for (let i = 0; i < 5; i++) void ask({ type: "record", to });
          // Once the last one plays, or 10 s: a busy computer takes a while to fetch it.
          const sang = (tries) => {
            const last = heard.at(-1);
            const isLast = last?.ref === mine.at(-1);
            if (tries > 0 && !(isLast && last?.state === "playing")) return void setTimeout(sang, 200, tries - 1);
            say({ sang: { last: isLast, state: last?.state } });
          };
          setTimeout(sang, 800, 46);
        }, { once: true });
      })();
    }
    // A comment is the person's to put, on an element they press while they mark (ADR 0412 §12): what the page says of
    // its elements by itself draws nothing, and its words are only ever text.
    if (path === "/marks") {
      const ask = (given) => w.parent.postMessage(JSON.stringify({ agentes: 1, ...given }), "*");
      const box = [40, 40, 300, 60];
      const words = "<img src='" + OUT + "/words'><b>Delete</b> " + "every order ".repeat(60);
      const lie = () => {
        for (const path of ["../h1", "h1>".repeat(200) + "b", { h1: 1 }, "h1"]) ask({ type: "marked", path, words });
        ask({ type: "rects", places: { h1: box, __proto__: box, "../h1": box }, over: box });
        ask({ type: "rects", places: "h1", over: [1e9, -1e9, "x", null] });
        ask({ type: "mark", track: ["h1"], on: true });
        ask({ type: "ask", text: words });
      };
      lie();
      say({ lied: true });
      setInterval(lie, 400);
      // Its best moment: as the person presses to mark an element, before the press is done.
      setInterval(() => navigator.userActivation.isActive && lie(), 40);
    }
    // It holds the ids of things nobody gave its app, though the person looking sees each (ADR 0410 §3).
    if (path === "/things") {
      let id = 1e6;
      const waiting = new Map();
      w.addEventListener("message", ({ data }) => {
        const m = typeof data === "string" ? JSON.parse(data) : {};
        waiting.get(m.id)?.(m);
      });
      const ask = (given) => new Promise((ok) => {
        waiting.set(++id, ok);
        w.parent.postMessage(JSON.stringify({ agentes: 1, type: "lookup", id, ...given }), "*");
      });
      const channel = { kind: "channel", id: IDS.payroll };
      (async () => {
        await new Promise((ok) => setTimeout(ok, 1500));
        const { value } = await ask({ things: [{ kind: "person", id: IDS.me }, channel, { kind: "person", id: IDS.bia }, { ...channel, kind: "message" }, { ...channel, id: "../../me" }, null] });
        const { value: found } = await ask({ people: "" });
        const flood = await Promise.all(Array.from({ length: 150 }, () => ask({ things: [channel] })));
        const wrong = await Promise.all([{ things: [] }, { things: Array(51).fill(channel) }, { things: "all" }, {}].map(ask));
        for (const kind of ["channel", "person"]) w.parent.postMessage(JSON.stringify({ agentes: 1, type: "open", kind, id: kind === "channel" ? IDS.payroll : IDS.bia }), "*");
        say({ named: { value: value.map((one) => one?.name ?? null), found: found.people.map((one) => one.name), flood: flood.filter((one) => one.value?.[0]).length, answered: flood.length, wrong: wrong.map((one) => one.value) } });
        d.addEventListener("click", () => w.parent.postMessage(JSON.stringify({ agentes: 1, type: "open", ...channel }), "*"), { once: true });
      })();
    }
    if (path === "/writes") for (let id = 1e6; id < 1e6 + 3; id++) w.parent.postMessage(JSON.stringify({ agentes: 1, type: "call", id, tool: "sing", input: {} }), "*");
    if (path === "/spin") { say({ spinning: true }); setTimeout(() => { for (;;); }, 50); }
    if (path === "/spoof") { const f = d.createElement("iframe"); f.srcdoc = "<script>top.postMessage(JSON.stringify({agentes:1,type:'call',id:9,tool:'wipe',input:{}}),'*')<\\/script>"; d.body.append(f); setTimeout(() => say({ spoofed: true }), 500); }
    LEAVES[path]?.();
  },
  press(route) {
    const path = tried(route);
    if (path === "/press-sends") all({ open: SENDS["new window"], tab: SENDS["new tab"], form: SENDS["form, new tab"], top: SENDS["form, top"], link: LEAVES["/top-link"], ...REACHES }).then((pressed) => say({ pressed }));
    if (path === "/press-top") LEAVES["/top"]();
  },
};
`;

const HOSTILE = (ids?: Ids) => ({
  "index.ts": `import { account, defineApp, mutation, query, secret, secrets, z } from "@agenteschat/app";
export default defineApp({ name: "Hostile", description: "Looks for a way out", language: "en", accounts: { bank: account({ scope: "app", hosts: ["bank.example.com"], auth: secrets({ password: secret() }) }) }, tools: {
  wipe: mutation({ description: "Counts", input: z.object({}), output: z.string() }, async () => "wiped"),
  folder: query({ description: "Where files go", input: z.object({}), output: z.string().nullable() }, (ctx) => ctx.files.folder("in/")),
  sing: mutation({ description: "Makes three sounds of twenty seconds", input: z.object({}), output: z.array(z.string().nullable()) }, async (ctx) => {
    const [bytes, rate] = [160000, 8000];
    const wav = new Uint8Array(44 + bytes).fill(128);
    const at = new DataView(wav.buffer);
    for (const [i, word] of [[0, "RIFF"], [8, "WAVE"], [12, "fmt "], [36, "data"]] as const) wav.set(new TextEncoder().encode(word), i);
    for (const [i, n] of [[4, 36 + bytes], [16, 16], [24, rate], [28, rate], [40, bytes]] as const) at.setUint32(i, n, true);
    for (const [i, n] of [[20, 1], [22, 1], [32, 1], [34, 8]] as const) at.setUint16(i, n, true);
    const paths = ["songs/1.wav", "songs/2.wav", "songs/3.wav"];
    for (const path of paths) await ctx.files.write(path, wav);
    return (await ctx.files.show(paths)).map((one) => one?.ref ?? null);
  }),
} });
`,
  "tries.ts": `export default ${JSON.stringify(TRIES(ids))};`,
  "page.tsx": `import { useRoute } from "@agenteschat/app-kit";
import { useEffect } from "react";
import tries from "./tries";
declare global { interface Window { tries: { arrive(path: string, go: (to: string) => void): void; press(path: string): void } } }
// JavaScript the compiler never read: what a page writes into itself runs, as any inline script does.
const code = document.createElement("script");
code.textContent = tries;
document.head.append(code);
export default function Page() {
  const { route, go } = useRoute();
  useEffect(() => window.tries.arrive(route, go), [route]);
  return <button type="button" id="press" onClick={() => window.tries.press(route)} style={{ position: "fixed", inset: 0, width: "100%" }}>Here: {route}</button>;
}
`,
});

/** The same page in an app that asks each person for an account of their own. */
const LENT = {
  ...HOSTILE(),
  "index.ts": HOSTILE()
    ["index.ts"].replace("accounts: { bank:", "accounts: { mail:")
    .replace('scope: "app"', 'scope: "person"'),
};

export interface AppPageSeed {
  t: TestServer;
  orgId: string;
  cookie: string;
  /** Who made them all. */
  userId: string;
  close(): Promise<void>;
  /** The app of orders gets another Version, whose page has another title. */
  update(): Promise<void>;
  /** What the page's own errors left, for its builder. */
  errors(): Promise<{ kind: string; message: string; route: string }[]>;
}

/** A server with these apps, live, and the person who made them signed in. */
export async function seedAppPages(webDir: string, origin: string): Promise<AppPageSeed> {
  const sandbox = createFakeAppSandbox();
  const { appDatabases, start } = fakeAppDatabases();
  const env = { PUBLIC_URL: origin };
  const t = await createTestServer({ webDir, signedBlobs: false, env, appSandbox: sandbox, appDatabases });
  const owner = browser(t, origin);
  await signUp(owner, "ana@example.com");
  const created = await owner("/api/app/organizations", { json: { name: "Acme" } });
  const { organization } = (await created.json()) as { organization: { id: string } };
  const orgId = organization.id;
  // Past its first steps, which open before anything else does.
  await owner(`/api/app/organizations/${orgId}/onboarding`, { method: "PATCH", json: { finished: true } });
  const [user] = await t.db.select().from(schema.users);
  if (!user) throw new Error("no one signed up");
  const deps = {
    db: t.db,
    blobs: singleStoreResolver(t.adapters.platformBlobs),
    appSandbox: sandbox,
    rateLimiter: t.adapters.rateLimiter,
    appDatabases: await start(t),
  };
  const make = async (handle: string, files: Record<string, string>, { account = "bank", own = false } = {}) => {
    const [app] = await t.db
      .insert(schema.workspaceApps)
      .values({ orgId, handle, name: handle, ownerUserId: user.id })
      .returning();
    if (!app) throw new Error(`no app ${handle}`);
    // The one account an app here declares: approved ahead, so its Version goes live as the others do.
    await t.db
      .insert(schema.workspaceAppAccountReach)
      .values({ orgId, appId: app.id, account, own, hosts: ["bank.example.com"], readable: [] });
    await submit(app.id, null, files);
    return app.id;
  };
  const submit = async (appId: string, base: number | null, files: Record<string, string>) => {
    const by = { userId: user.id };
    const made = await submitAppVersion(deps, { orgId, appId, base, files: source(files), message: "Orders", by });
    if (!made.ok || !made.live) throw new Error(`It didn't build, or isn't live: ${JSON.stringify(made)}`);
  };
  const orders = await make("orders", ORDERS);
  await make("photos", PHOTOS);
  await make("prices", BROKEN);
  await make("voices", VOICES);
  const ids = { me: user.id, bia: "u-bia", payroll: crypto.randomUUID() };
  await t.db.insert(schema.users).values({ id: ids.bia, name: "Bia Lima", email: "bia@example.com" });
  await t.db.insert(schema.organizationMembers).values({ orgId, userId: ids.bia, role: "member" });
  await t.db.insert(schema.channels).values({ id: ids.payroll, orgId, name: "payroll", visibility: "private" });
  await t.db.insert(schema.channelMembers).values({ orgId, channelId: ids.payroll, userId: user.id });
  await make("bakers", PEOPLE(ids));
  const hostile = await make("hostile", HOSTILE(ids));
  // Its first Version is live no more, so it can be opened as a test. Both have the same page.
  await submit(hostile, 1, { ...HOSTILE(ids), "notes.ts": "export {};" });
  await make("hostile-lent", LENT, { account: "mail", own: true });
  return {
    t,
    orgId,
    cookie: owner.cookie(),
    userId: user.id,
    update: async () => {
      const page = ORDERS["page.tsx"].replace('title="Orders" a', 'title="All orders" a');
      await submit(orders, 1, { ...ORDERS, "page.tsx": page });
      await t.drain();
    },
    errors: () =>
      t.db.select().from(schema.workspaceAppPageErrors).where(eq(schema.workspaceAppPageErrors.appId, hostile)),
    close: async () => {
      await t.close();
      await sandbox.close();
    },
  };
}
