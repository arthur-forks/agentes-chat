// Throwaway: the test site of the scripted-Visit trial. Not product code.
//   https://site.test:8443 and https://other.test:9443 ask for a client certificate and say who presented one;
//   http://site.test:8080 has the pages of the fifty-command script, the files to download and a sink for a PUT.
import { readFileSync } from "node:fs";
import tlsServer from "node:tls";

const dir = process.argv[2] ?? "/tmp/certs";
const tls = {
  key: readFileSync(`${dir}/server.key`),
  cert: readFileSync(`${dir}/server.crt`),
  ca: readFileSync(`${dir}/ca.crt`),
  requestCert: true,
  rejectUnauthorized: false,
};
/** What each TLS handshake carried, newest last: the trial reads it at /seen. */
const seen: { port: number; at: number; subject: string | null; authorized: boolean }[] = [];
for (const port of [8443, 9443]) {
  // Raw TLS with a hand-written answer: Bun's node:https gives a request no peer certificate.
  tlsServer
    .createServer(tls, (socket) => {
      const peer = socket.getPeerCertificate();
      const subject = peer && Object.keys(peer).length > 0 ? String(peer.subject?.CN ?? "") : null;
      let head = "";
      socket.on("error", () => undefined);
      socket.on("data", (data) => {
        head += data.toString("latin1");
        if (!head.includes("\r\n\r\n")) return;
        const target = head.split(" ")[1] ?? "/";
        let body: string;
        let type = "text/html";
        if (target === "/seen") {
          body = JSON.stringify(seen.filter((s) => s.port === port));
          type = "application/json";
        } else {
          seen.push({ port, at: Date.now(), subject, authorized: socket.authorized });
          body = `<!doctype html><title>who</title><p id="cert" data-authorized="${socket.authorized}">${subject ?? "no certificate"}</p>`;
        }
        socket.end(
          `HTTP/1.1 200 OK\r\ncontent-type: ${type}\r\ncache-control: no-store\r\nconnection: close\r\ncontent-length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
        );
      });
    })
    .listen(port, "0.0.0.0");
}

const rows = Array.from(
  { length: 20 },
  (_, i) =>
    `<li class="row" data-id="${i + 1}" data-state="${i % 3 === 0 ? "due" : "paid"}"><a href="/invoice/${i + 1}">Invoice ${i + 1}</a> <span class="total">${(i + 1) * 10}.00</span></li>`,
).join("");
const form = `<!doctype html><title>Form</title>
<h1 id="title">Made Up Accounting</h1>
<form id="f" onsubmit="event.preventDefault(); document.querySelector('#out').textContent = 'saved ' + new FormData(this).get('name'); setTimeout(() => { const d = document.createElement('p'); d.id = 'late'; d.textContent = 'ready'; document.body.append(d); }, 300)">
  <input id="name" name="name" placeholder="Name"><input id="tax" name="tax" placeholder="Tax id">
  <input id="secret" name="secret" type="password">
  <select id="kind" name="kind"><option value="a">Monthly</option><option value="b">Yearly</option></select>
  <input id="agree" name="agree" type="checkbox">
  <button id="save" type="submit">Save</button>
</form>
<p id="out"></p>
<ul id="list">${rows}</ul>
<div id="rich"><b>bold</b> text <script>window.hidden = 'in a script'</script><i onclick="alert(1)">it</i></div>
<a id="next" href="/form?page=2">Next</a>`;

const files = `<!doctype html><title>Files</title>${[1, 20, 100]
  .map((mb) => `<a id="f${mb}" href="/file?mb=${mb}">report-${mb}mb.bin</a>`)
  .join(" ")} <a id="pdf" href="/file?mb=1&name=report.pdf">pdf</a> <a id="csv" href="/file?mb=1&name=report.csv">csv</a> <a id="xml" href="/file?mb=1&name=report.xml">xml</a> <a id="zip" href="/file?mb=1&name=report.zip">zip</a>`;
const chunk = new Uint8Array(1024 * 1024);
crypto.getRandomValues(chunk.subarray(0, 65536));
for (let i = 65536; i < chunk.length; i += 65536) chunk.copyWithin(i, 0, 65536);

/** Every request to the plain site, for the trial to read at /asked. */
const asked: string[] = [];
Bun.serve({
  port: 8080,
  hostname: "0.0.0.0",
  maxRequestBodySize: 1024 * 1024 * 1024,
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/asked") return Response.json(asked);
    asked.push(`${req.method} ${url.pathname}${url.search}`);
    if (url.pathname === "/file") {
      const mb = Number(url.searchParams.get("mb") ?? "1");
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
          "content-disposition": `attachment; filename="${url.searchParams.get("name") ?? `report-${mb}mb.bin`}"`,
        },
      });
    }
    if (url.pathname === "/files") return new Response(files, { headers: { "content-type": "text/html" } });
    if (url.pathname === "/sink" && req.method === "PUT") {
      let bytes = 0;
      for await (const part of req.body as unknown as AsyncIterable<Uint8Array>) bytes += part.length;
      return Response.json({ bytes });
    }
    return new Response(form, { headers: { "content-type": "text/html" } });
  },
});
console.log("site up");
