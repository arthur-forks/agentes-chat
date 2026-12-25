/** Files between a page and the server (ADR 0411 §11): a real Chrome, and a stand-in for the server's two addresses. */
import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { inflateSync } from "node:zlib";
import type { VisitAnswer, VisitCommand, VisitFile } from "@agenteschat/adapters/visits";
import { errorCode, waitFor } from "./helpers";
import { visitComputers } from "./visit-computer";
import { serveFiles, TOKEN } from "./visit-server";
import { canVisit, html, serveLarge, serveSites } from "./visit-sites";

setDefaultTimeout(60_000);

const SHOP = "https://shop.example.com";
const MOST = 1 << 20;
const PDF = "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj";
const large = canVisit ? serveLarge() : undefined;
const sites = canVisit
  ? serveSites(
      {
        "/": () =>
          html(`<a id="invoice" href="/invoice">Invoice</a><a id="guide" href="/guide">Guide</a>
          <a id="tab" target="_blank" href="/guide">Guide</a><a id="told" href="https://big.example.com/told/${400 * MOST}">1</a><a id="untold" href="https://big.example.com/${64 * MOST}">2</a>
          <a id="slow" href="/slow">3</a><a id="inside" download href="https://inside.example.com/router">4</a><a id="router" download href="https://inside.example.com/invoice">8</a>
          <button id="made" onclick="make()">5</button><button id="two" onclick="invoice.click();setTimeout(()=>guide.click(),600)">6</button>
          <button id="nothing">7</button><p id="p">here</p>
          <script>function make() {
            const to = document.createElement("a");
            to.href = URL.createObjectURL(new Blob(["<nfe/>"])); to.download = "note.xml"; to.click();
          }</script>`),
        // The password comes back in every way a page may show one.
        "/log-in": () =>
          html(`<title>Hello</title><form><input id="pass" type="password"><input id="shown"><textarea id="area"></textarea>
          <input id="press" type="submit"></form><p id="split">You typed <span></span><b></b>.</p><a id="to">Go on</a>
          <svg width="300" height="40"><text y="20" id="drawn"></text></svg><p id="after"></p><div id="shadow"></div><p id="calm">calm</p>
          <style>#after::after { content: attr(data-said) }</style>
          <script>pass.addEventListener("input", () => {
            const v = pass.value;
            document.title = v; shown.value = v; area.value = v; press.value = v; drawn.textContent = v; after.dataset.said = v;
            split.children[0].textContent = v.slice(0, 5); split.children[1].textContent = v.slice(5);
            to.href = "/?said=" + v; (shadow.shadowRoot ?? shadow.attachShadow({ mode: "open" })).textContent = v;
          })</script>`),
        "/send": () =>
          html(`<form action="/taken" method="post" enctype="multipart/form-data">
          <label id="label" for="file">Choose</label><input id="file" name="file" type="file" style="display:none">
          <input id="off" type="file" disabled><button id="go">Send</button></form><p id="has"></p>
          <script>file.addEventListener("change", () => { has.textContent = file.files[0].name + " " + file.files[0].size; })</script>`),
        "/taken": async (request) => {
          const file = (await request.formData()).get("file") as unknown as File;
          taken = { name: file.name, type: file.type, text: await file.text() };
          return html("<p>taken</p>");
        },
        "/invoice": () => attached("1;Forty lamps", "filename*=UTF-8''mar%C3%A7o.csv"),
        "/framed": () => html(`<iframe src="/" width="900" height="500"></iframe>`),
        // Shown by the site, not sent as a file.
        "/guide": () => new Response(PDF, { headers: { "content-type": "application/pdf" } }),
        "/slow": () =>
          attached(new ReadableStream({ start: (to) => to.enqueue(new Uint8Array(100_000)) }), "filename=slow"),
        "/broken": () => attached(broken(), "filename=broken"),
      },
      large,
    )
  : null;
function attached(body: string | ReadableStream, name: string, headers = {}) {
  const its = { "content-type": "application/octet-stream", "content-disposition": `attachment; ${name}`, ...headers };
  return new Response(body, { headers: its });
}
function broken() {
  let pieces = 0;
  return new ReadableStream<Uint8Array>({
    pull: (to) => (pieces++ < 3 ? to.enqueue(new Uint8Array(50_000)) : to.error(new Error("cut"))),
  });
}
/** What a form sent as its file. */
let taken: { name: string; type: string; text: string } | null = null;
const server = serveFiles();
const computer = visitComputers(sites);
afterAll(() => Promise.all([large?.stop(), sites?.stop(), server.stop()]));

/** Every file under the folders that Visits have on the computer, but for Chrome's own. */
function left(home: string): string[] {
  const all = readdirSync(path.join(home, "visits"), { recursive: true, withFileTypes: true });
  const isChromes = (folder: string) => folder.split(path.sep).includes("profile");
  return all.filter((one) => one.isFile() && !isChromes(one.parentPath)).map(({ name }) => name);
}
/** A page of the shop's open on a computer that this server is the server of. */
async function visiting(page = "/", { key, ...setup }: Parameters<typeof computer>[0] & { key?: string } = {}) {
  const on = computer({ server: { url: server.url, token: TOKEN }, ...setup });
  const { visit, run, close } = await on.open(["shop.example.com", "big.example.com"], undefined, key);
  await run({ verb: "goto", url: `${SHOP}${page}` });
  const made = async (command: VisitCommand) => ((await run(command)) as { value: VisitFile }).value;
  const send = async (file: string) => {
    const to = server.waits();
    return { ...((await on.ask({ op: "visit.send", visit, file, to })) as { sent: boolean }), ...to };
  };
  return { ...on, visit, run: run as (command: VisitCommand) => Promise<VisitAnswer>, close, made, send };
}

/** What a PDF of Chrome's says in its links, its title and its letters, by each font's own table of them. */
function inPdf(pdf: Buffer) {
  const whole = pdf.toString("latin1");
  const streams = [...whole.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)].map(([, body = ""]) => {
    try {
      return inflateSync(Buffer.from(body, "latin1")).toString("latin1");
    } catch {
      return "";
    }
  });
  const table = new Map<string, string>();
  for (const one of streams.filter((its) => its.includes("beginbfchar") || its.includes("beginbfrange"))) {
    const letter = (hex: string) => Buffer.from(hex, "hex").swap16().toString("utf16le");
    for (const [, from = "", to = ""] of one.matchAll(/^<([0-9A-F]{4})> <([0-9A-F]{4})>$/gm))
      table.set(from, letter(to));
    for (const [, from = "", to = "", first = ""] of one.matchAll(
      /^<([0-9A-F]{4})> <([0-9A-F]{4})> <([0-9A-F]{4})>$/gm,
    ))
      for (let at = 0; at <= Number.parseInt(to, 16) - Number.parseInt(from, 16); at++) {
        const hex = (text: string) => (Number.parseInt(text, 16) + at).toString(16).toUpperCase().padStart(4, "0");
        table.set(hex(from), letter(hex(first)));
      }
  }
  const drawn = streams.filter((one) => /\bT[jJ]\b/.test(one)).join("");
  const letters = [...drawn.matchAll(/<([0-9A-F]+)>/g)].map(([, hex = ""]) =>
    (hex.match(/.{4}/g) ?? []).map((one) => table.get(one) ?? "").join(""),
  );
  return {
    links: [...(whole + streams.join("")).matchAll(/\/URI \((.*?)\)/g)].map(([, to]) => to),
    title: (whole + streams.join("")).match(/\/Title.*/)?.[0] ?? "",
    letters: letters.join(""),
  };
}
const refused = (code: string, rest = {}) => ({ refused: expect.objectContaining({ code, ...rest }) });

describe.skipIf(!canVisit)("a file from a page", () => {
  test("a download answers with its name and size, goes to the server and leaves nothing on the computer", async () => {
    const { home, made, send } = await visiting();
    const file = await made({ verb: "download", from: "#invoice", most: MOST });
    expect(file).toEqual({ file: expect.any(String), name: "março.csv", size: 13 });
    expect(left(home)).toHaveLength(1);
    const { sent, id } = await send(file.file);
    expect([sent, String(server.whatCame(id))]).toEqual([true, "1;Forty lamps"]);
    expect(left(home)).toEqual([]);
    expect(server.strangers).toEqual([]);
  });

  test("a PDF the page shows, one in a new tab and one a script makes are downloads like any other", async () => {
    const { home, made, run, send } = await visiting();
    for (const from of ["#guide", "#tab", { url: `${SHOP}/guide` }]) {
      const file = await made({ verb: "download", from, most: MOST });
      expect(file).toMatchObject({ name: "guide.pdf", size: PDF.length });
      expect(String(server.whatCame((await send(file.file)).id))).toBe(PDF);
      // The page that had it is still the one there.
      expect(await run({ verb: "text", target: "#p" })).toEqual({ value: "here" });
    }
    expect(await made({ verb: "download", from: "#made", most: MOST })).toMatchObject({ name: "note.xml", size: 6 });
    expect(await run({ verb: "goto", url: `${SHOP}/guide` })).toEqual(
      refused("navigation_stalled", { reason: "download" }),
    );
    expect(left(home)).toEqual([]);
  });

  test("one from inside a network isn't given, though all of it came before its address was looked up", async () => {
    // A link in a frame: what a frame goes to isn't looked at as the page's own is.
    const lookup = async (host: string) => {
      if (host.startsWith("inside.")) await Bun.sleep(700);
      return host.startsWith("inside.") ? ["10.0.0.7"] : ["203.0.113.7"];
    };
    const { home, run } = await visiting("/framed", { lookup });
    expect(await run({ verb: "download", from: "#router", most: MOST })).toEqual(
      refused("host_not_approved", { reason: "private" }),
    );
    expect(left(home)).toEqual([]);
  });

  test("one that is too large is stopped as soon as its size is known, and nothing of it stays", async () => {
    const { home, run } = await visiting();
    const tooLarge = refused("message_too_large", { what: "big.bin" });
    expect(await run({ verb: "download", from: "#told", most: MOST })).toEqual(tooLarge);
    // Its size came before it, so most of it never left the site.
    expect(large?.sent()).toBeLessThan(100 * MOST);
    expect(left(home)).toEqual([]);
    expect(await run({ verb: "download", from: "#untold", most: MOST })).toEqual(tooLarge);
    await run({ verb: "text", target: "#p" });
    expect(left(home)).toEqual([]);
  });

  test("what nobody asked for never stays: a click's, a second file, one nobody had sent", async () => {
    const { home, run, made } = await visiting();
    expect(await run({ verb: "click", target: "#invoice" })).toEqual({ value: null });
    await run({ verb: "click", target: "#slow" });
    await waitFor(() => left(home).length === 0);
    const first = await made({ verb: "download", from: "#two", most: MOST });
    expect(first.name).toBe("março.csv");
    await Bun.sleep(1000);
    expect(left(home)).toEqual([first.file]);
    await run({ verb: "text", target: "#p" });
    expect(left(home)).toEqual([]);
  });

  test("says when none begins, when the site cuts it and when it comes from inside a network", async () => {
    const { home, run } = await visiting();
    expect(await run({ verb: "download", from: "#nothing", most: MOST, timeoutMs: 1000 })).toEqual(
      refused("element_not_found", { what: "#nothing", seconds: 1, reason: "no_download" }),
    );
    expect(await run({ verb: "download", from: { url: `${SHOP}/broken` }, most: MOST })).toEqual(
      refused("navigation_stalled", { reason: "download_failed" }),
    );
    expect(await run({ verb: "download", from: "#inside", most: MOST })).toEqual(refused("host_not_approved"));
    expect(await run({ verb: "download", from: { url: "https://elsewhere.example.org/a" }, most: MOST })).toEqual(
      refused("host_not_approved", { what: "elsewhere.example.org" }),
    );
    expect(left(home)).toEqual([]);
  });

  test("a Visit that ends takes its files along, a kept profile's too, and so does a runner that starts again", async () => {
    const { home, visits, made, run, close } = await visiting("/", { key: "a".repeat(64) });
    await made({ verb: "download", from: "#invoice", most: MOST });
    expect(left(home)).toHaveLength(1);
    await close();
    expect(readdirSync(path.join(home, "visits"))).toEqual([]);
    expect(await run({ verb: "text", target: "#p" })).toEqual(refused("visit_expired"));
    // Closed while one comes: that one goes with it.
    const other = await visiting("/", { home });
    const cut = other.run({ verb: "download", from: "#slow", most: MOST });
    await waitFor(() => left(home).length > 0);
    await other.close();
    expect(await cut).toEqual(refused("visit_expired"));
    expect(readdirSync(path.join(home, "visits"))).toEqual([]);
    // As a runner that was killed leaves it.
    await visits.shutDown();
    mkdirSync(path.join(home, "visits", "left"));
    writeFileSync(path.join(home, "visits", "left", "invoice"), "1");
    const again = await visiting("/", { home });
    expect(left(home)).toEqual([]);
    await again.close();
  });

  test("only a file of the Visit's own goes, only where the server says, and only once", async () => {
    const on = await visiting();
    const { file } = await on.made({ verb: "download", from: "#invoice", most: MOST });
    const other = await on.open();
    const to = server.waits();
    const send = (asked: object) => on.ask({ op: "visit.send", visit: on.visit, file, to, ...asked });
    expect(await send({ visit: other.visit })).toEqual({ sent: false });
    expect(await send({ file: "../../agent.json" })).toEqual({ sent: false });
    expect(await errorCode(() => send({ to: { id: "../uploads/1", partSize: 1 } }))).toBe("bad_request");
    expect(await send({})).toEqual({ sent: true });
    expect(await send({})).toEqual({ sent: false });
    // One the server doesn't wait for is refused there, and goes all the same.
    const again = await on.made({ verb: "download", from: "#invoice", most: MOST });
    expect(await errorCode(() => send({ file: again.file, to: { id: crypto.randomUUID(), partSize: 9 } }))).toBe(
      "upload_failed",
    );
    expect(left(on.home)).toEqual([]);
  });

  test("a picture of what shows, and the whole page as a PDF, are files too", async () => {
    const { home, made, send } = await visiting();
    const picture = await made({ verb: "screenshot", most: MOST });
    expect(picture.name).toBe("screenshot.png");
    const png = server.whatCame((await send(picture.file)).id);
    expect([png.byteLength, png.subarray(1, 4).toString()]).toEqual([picture.size, "PNG"]);
    const page = await made({ verb: "pdf", most: MOST });
    expect(page.name).toBe("page.pdf");
    const pdf = server.whatCame((await send(page.file)).id);
    expect([pdf.byteLength, pdf.subarray(0, 5).toString()]).toEqual([page.size, "%PDF-"]);
    expect(left(home)).toEqual([]);
  });

  test("a page of more bytes than there is room for makes no file", async () => {
    const { home, run } = await visiting();
    expect(await run({ verb: "screenshot", most: 1000 })).toEqual(refused("message_too_large"));
    expect(await run({ verb: "pdf", most: 1000 })).toEqual(refused("message_too_large"));
    expect(left(home)).toEqual([]);
  });

  test("a typed password is dots in a picture and nowhere in a PDF, and the page is as it was after", async () => {
    const { visit, made, run, send, typeSecret } = await visiting("/log-in");
    const secret = "open-sesame-42";
    const looks = async () => server.whatCame((await send((await made({ verb: "screenshot", most: MOST })).file)).id);
    const before = await looks();
    expect((await typeSecret(visit, "#pass", secret)).answer).toEqual({ value: "shop.example.com" });
    const picture = await looks();
    expect(picture.equals(before)).toBe(false);
    const pdf = server.whatCame((await send((await made({ verb: "pdf", most: MOST })).file)).id);
    const { links, title, letters } = inPdf(pdf);
    expect([links.join(), title]).toEqual([
      expect.not.stringContaining("sesame"),
      expect.not.stringContaining("sesame"),
    ]);
    // "calm" is there to be read, so what isn't there is hidden and not merely unread.
    expect(letters).toMatch(/Go on.*calm/s);
    for (const piece of ["open-", "sesame", secret.slice(5)]) expect(letters).not.toContain(piece);
    expect(await run({ verb: "attr", target: "#split", name: "style" })).toEqual({ value: null });
    expect(await run({ verb: "attr", target: "#to", name: "href" })).toEqual({ value: "/?said=•••" });
  });

  test("a file of the app's is in the page's field, and gone from the computer before the form is sent", async () => {
    const { home, run } = await visiting("/send");
    const file = await server.offers("nota é.xml", new TextEncoder().encode("<nfe/>"));
    expect(await run({ verb: "upload", target: "#file", file })).toEqual({ value: null });
    expect(left(home)).toEqual([]);
    expect(await run({ verb: "text", target: "#has" })).toEqual({ value: "nota é.xml 6" });
    await run({ verb: "click", target: "#go" });
    expect(taken).toMatchObject({ name: "nota é.xml", text: "<nfe/>" });
    expect(server.strangers).toEqual([]);
    // By the label a person would press, too; and an empty file is one.
    await run({ verb: "goto", url: `${SHOP}/send` });
    const empty = await server.offers("empty.txt", new Uint8Array());
    expect(await run({ verb: "upload", target: "#label", file: empty })).toEqual({ value: null });
    expect(await run({ verb: "text", target: "#has" })).toEqual({ value: "empty.txt 0" });
  });

  test("no file comes to the computer for a field that takes none, and one that came damaged is not given", async () => {
    const { home, run } = await visiting("/send", { elementMs: 300 });
    const file = await server.offers("a.txt", new Uint8Array(9));
    const asked = server.asked.length;
    expect(await run({ verb: "upload", target: "#go", file })).toEqual(
      refused("invalid_input", { what: "#go", reason: "not_a_file_field" }),
    );
    expect(await run({ verb: "upload", target: "#off", file })).toEqual(
      refused("element_not_found", { reason: "disabled" }),
    );
    expect(server.asked).toHaveLength(asked);
    const damaged = { ...file, sha256: "0".repeat(64) };
    expect(await errorCode(() => run({ verb: "upload", target: "#file", file: damaged }))).toBe("pull_failed");
    expect(await run({ verb: "text", target: "#has" })).toEqual({ value: "" });
    expect(left(home)).toEqual([]);
  });
});
