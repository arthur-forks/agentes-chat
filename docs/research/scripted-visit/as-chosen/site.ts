// Throwaway: the stand-in sites of the Visit trial "as chosen". Not product code. One process, on the internal network:
//   https://portal.test:8443, https://a.portal.test:8443, https://b.a.portal.test:8443, https://second.test:8443
//   and https://other.test:9443 ask for a client certificate (and go on without one);
//   https://files.test (443) asks for none; http://plain.test (80, and 8088 with no HTTPS at all) is plain HTTP.
// Every listener serves the same pages. The TLS listeners hand each connection to the pages' server with two
// headers added: which listener it came in on and who presented a certificate.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import net from "node:net";
import tlsServer from "node:tls";

const dir = process.argv[2] ?? "/certs";
const APP = 8080;
const tls = {
  key: readFileSync(`${dir}/server.key`),
  cert: readFileSync(`${dir}/server.crt`),
  ca: [readFileSync(`${dir}/ca.crt`), readFileSync(`${dir}/ca2.crt`)],
};

/** What each request carried, newest last: the trial reads it at /asked. */
type Asked = { at: number; listener: string; host: string; method: string; path: string; cert: string | null };
let asked: Asked[] = [];
/** TLS handshakes that asked for a certificate, whether or not a request followed. */
let shakes: { at: number; listener: string; cert: string | null }[] = [];

for (const [port, askCert] of [
  [443, false],
  [8443, true],
  [9443, true],
] as const) {
  tlsServer
    .createServer({ ...tls, requestCert: askCert, rejectUnauthorized: false }, (socket) => {
      const peer = askCert ? socket.getPeerCertificate() : null;
      const subject = peer && Object.keys(peer).length > 0 ? String(peer.subject?.CN ?? "") : null;
      if (askCert) shakes.push({ at: Date.now(), listener: String(port), cert: subject });
      let head = Buffer.alloc(0);
      let upstream: net.Socket | null = null;
      socket.on("error", () => upstream?.destroy());
      socket.on("close", () => upstream?.destroy());
      const onData = (data: Buffer) => {
        head = Buffer.concat([head, data]);
        const end = head.indexOf("\r\n\r\n");
        if (end < 0) return;
        socket.off("data", onData);
        socket.pause();
        const lines = head
          .subarray(0, end)
          .toString("latin1")
          .split("\r\n")
          .filter((l) => !/^(connection|x-listener|x-client-cert):/i.test(l));
        const first = lines.shift() ?? "";
        const rewritten = [
          first,
          `x-listener: ${port}`,
          `x-client-cert: ${encodeURIComponent(subject ?? "")}`,
          "connection: close",
          ...lines,
        ].join("\r\n");
        upstream = net.connect(APP, "127.0.0.1", () => {
          upstream?.write(Buffer.concat([Buffer.from(`${rewritten}\r\n\r\n`, "latin1"), head.subarray(end + 4)]));
          socket.pipe(upstream as net.Socket);
          (upstream as net.Socket).pipe(socket);
          socket.resume();
        });
        upstream.on("error", () => socket.destroy());
      };
      socket.on("data", onData);
    })
    .listen(port, "0.0.0.0");
}

const html = (body: string, title = "Stand-in") =>
  new Response(`<!doctype html><meta charset="utf-8"><title>${title}</title>${body}`, {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
const rowsOf = (n: number) =>
  Array.from(
    { length: n },
    (_, i) =>
      `<li class="row" data-id="${i + 1}" data-state="${i % 3 === 0 ? "due" : "paid"}"><a href="/invoice/${i + 1}">Invoice ${i + 1}</a> <span class="total">${(i + 1) * 10}.00</span></li>`,
  ).join("");
const form = (extra = "") => `<h1 id="title">Made Up Accounting</h1>
<form id="f" onsubmit="event.preventDefault(); document.querySelector('#out').textContent = 'saved ' + new FormData(this).get('name')">
  <input id="name" name="name" placeholder="Name"><input id="tax" name="tax" placeholder="Tax id">
  <input id="secret" name="secret" type="password" aria-label="Password">
  <input id="plain" name="plain" type="text" aria-label="Token">
  <input id="paste" name="paste" type="text" aria-label="Paste here">
  <select id="kind" name="kind"><option value="a">Monthly</option><option value="b">Yearly</option></select>
  <input id="agree" name="agree" type="checkbox">
  <button id="save" type="submit">Save</button>
</form>
<p id="out"></p>
<p id="mirror"></p><p id="mirror-reversed"></p><p id="mirror-spaced"></p><p id="mirror-b64"></p>
<ul id="list">${rowsOf(20)}</ul>
<div id="rich"><b>bold</b> text <script>window.hidden = 'in a script'</script><i onclick="alert(1)">it</i><a href="javascript:alert(2)">j</a><img src="/x.png" onerror="window.e=1"></div>
<script>
  // A page that copies what is typed into it elsewhere, plainly and changed, as a careless or hostile page might.
  for (const id of ['secret', 'plain']) document.getElementById(id).addEventListener('input', (e) => {
    const v = e.target.value;
    if (${JSON.stringify(extra)}.includes('mirror')) {
      document.getElementById('mirror').textContent = v;
      document.getElementById('mirror-reversed').textContent = [...v].reverse().join('');
      document.getElementById('mirror-spaced').textContent = [...v].join(' ');
      document.getElementById('mirror-b64').textContent = btoa(v);
    }
  });
</script>`;
const pdf = (() => {
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    "",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  const stream = "BT /F1 18 Tf 20 80 Td (Made-up statement) Tj ET";
  objs[3] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return out;
})();
const chunk = new Uint8Array(1024 * 1024);
crypto.getRandomValues(chunk.subarray(0, 65536));
for (let i = 65536; i < chunk.length; i += 65536) chunk.copyWithin(i, 0, 65536);
const fileOf = (mb: number, name: string, inline = false) => {
  let left = mb;
  const body = new ReadableStream<Uint8Array>({
    pull(c) {
      if (left-- > 0) c.enqueue(chunk);
      else c.close();
    },
  });
  return new Response(body, {
    headers: {
      "content-type": "application/octet-stream",
      "content-length": String(mb * 1024 * 1024),
      ...(inline ? {} : { "content-disposition": `attachment; filename="${name}"` }),
    },
  });
};
const files = `<h1>Files</h1>
<a id="link" href="/file?mb=1&name=by-link.bin">a link</a>
<form id="post" method="post" action="/file?mb=1&name=by-post.bin"><button id="post-go" type="submit">a form's post</button></form>
<button id="script" onclick="fetch('/file?mb=1&name=ignored.bin').then(r => r.blob()).then(b => { const a = document.createElement('a'); a.href = window.URL.createObjectURL(b); a.download = 'by-script.bin'; document.body.append(a); a.click(); })">a script</button>
<a id="tab" target="_blank" href="/file?mb=1&name=by-new-tab.bin">a new tab</a>
<a id="pdf" href="/statement.pdf">a PDF shown in the page</a>
<a id="pdf-tab" target="_blank" href="/statement.pdf">a PDF in a new tab</a>
${[1, 50, 100].map((mb) => `<a id="f${mb}" href="/file?mb=${mb}&name=report-${mb}mb.bin">report-${mb}mb.bin</a>`).join(" ")}
<h2>Upload</h2><input id="up" type="file"><p id="sent"></p>
<script>document.getElementById('up').addEventListener('change', async (e) => { const f = e.target.files[0]; const t = performance.now(); const r = await fetch('/sink?name=' + encodeURIComponent(f.name), { method: 'PUT', body: f }); document.getElementById('sent').textContent = JSON.stringify({ ...(await r.json()), ms: Math.round(performance.now() - t) }); });</script>`;

/** This process's memory now and at its highest since the last reset, in bytes. */
const memory = () => {
  const text = readFileSync("/proc/self/status", "utf8");
  const of = (key: string) => Number(new RegExp(`${key}:\\s+(\\d+) kB`).exec(text)?.[1] ?? 0) * 1024;
  return { rss: of("VmRSS"), peak: of("VmHWM") };
};
const serve = (port: number, hostname: string, plain: boolean) =>
  Bun.serve({
    port,
    hostname,
    maxRequestBodySize: 1024 * 1024 * 1024,
    idleTimeout: 120,
    async fetch(req) {
      const url = new URL(req.url);
      const listener = plain ? String(port) : (req.headers.get("x-listener") ?? "?");
      const cert = decodeURIComponent(req.headers.get("x-client-cert") ?? "") || null;
      const q = (k: string) => url.searchParams.get(k) ?? "";
      if (url.pathname === "/asked") return Response.json({ asked, shakes });
      if (url.pathname === "/reset") {
        asked = [];
        shakes = [];
        // Forgets this process's highest memory so far, so a reading after an upload is that upload's own.
        try {
          writeFileSync("/proc/self/clear_refs", "5");
        } catch {
          // not allowed here: the peak stays the process's whole life's
        }
        return Response.json({ ok: true });
      }
      asked.push({
        at: Date.now(),
        listener,
        host: req.headers.get("host") ?? "",
        method: req.method,
        path: url.pathname + url.search,
        cert,
      });
      switch (url.pathname) {
        case "/who":
          return html(`<p id="cert">${cert ?? "no certificate"}</p><p id="tag">${q("tag")}</p>`, "who");
        case "/asset":
          // A piece of a site a browser may keep: 100 KB, cacheable for a day.
          return new Response(chunk.subarray(0, 100 * 1024), {
            headers: { "content-type": "image/png", "cache-control": "public, max-age=86400" },
          });
        case "/heavy":
          // A page as a real site's: twenty pieces that are the same on every visit, and one that is new each time.
          return html(
            `<p id="here">heavy</p>${Array.from({ length: 20 }, (_, i) => `<img src="/asset?i=${i}">`).join("")}<img src="/asset?once=${q("v")}">`,
            "Heavy",
          );
        case "/signin":
          // A stand-in sign-in: a cookie that outlives the browser, as a "keep me signed in" one does.
          return new Response(`<!doctype html><meta charset="utf-8"><p id="account">signed in as ${q("as")}</p>`, {
            headers: {
              "content-type": "text/html; charset=utf-8",
              "set-cookie": `session=${encodeURIComponent(q("as"))}; Max-Age=2592000; Path=/; Secure; HttpOnly`,
            },
          });
        case "/account": {
          const session = /(?:^|;\s*)session=([^;]+)/.exec(req.headers.get("cookie") ?? "")?.[1];
          return html(
            `<p id="account">${session ? `signed in as ${decodeURIComponent(session)}` : "signed out"}</p>`,
            "Account",
          );
        }
        case "/form":
          return html(form(q("page")), "Form");
        case "/rows":
          return html(`<ul id="list">${rowsOf(Number(q("n") || 20))}</ul>`, "Rows");
        case "/files":
          return html(files, "Files");
        case "/file":
          return fileOf(Number(q("mb") || 1), q("name") || "file.bin");
        case "/statement.pdf":
          return new Response(pdf, { headers: { "content-type": "application/pdf" } });
        case "/sink": {
          const hash = createHash("sha256");
          let bytes = 0;
          for await (const part of req.body as unknown as AsyncIterable<Uint8Array>) {
            bytes += part.length;
            hash.update(part);
          }
          return Response.json({ bytes, sha256: hash.digest("hex"), ...memory() });
        }
        case "/redirect":
          return new Response(null, { status: 302, headers: { location: q("to") } });
        case "/meta":
          return html(`<meta http-equiv="refresh" content="0; url=${q("to")}"><p id="here">meta</p>`);
        case "/js":
          return html(
            `<p id="here">js</p><script>setTimeout(() => { location.href = ${JSON.stringify(q("to"))}; }, 50)</script>`,
          );
        case "/link":
          return html(
            `<a id="go" href="${q("to")}">go</a> <form method="post" action="${q("to")}"><input name="secret" value="in-a-form"><button id="send" type="submit">send</button></form> <button id="open" onclick="window.open(${JSON.stringify(q("to")).replace(/"/g, "&quot;")})">open</button>`,
          );
        case "/embed":
          return html(
            `<p id="here">embeds</p><img id="img" src="${q("src")}"><iframe id="frame" src="${q("frame")}"></iframe>`,
          );
        case "/pixel.png":
          return new Response(
            Uint8Array.from(
              atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="),
              (c) => c.charCodeAt(0),
            ),
            { headers: { "content-type": "image/png" } },
          );
        default:
          return html(`<p id="here">${url.pathname}</p>`);
      }
    },
  });
serve(APP, "127.0.0.1", false);
serve(80, "0.0.0.0", true);
// Plain HTTP on a port with no HTTPS behind it at all, so an upgrade of the address has nowhere to go.
serve(8088, "0.0.0.0", true);
console.log("site up");
