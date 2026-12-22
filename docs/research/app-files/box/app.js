// The app: one worker with a mode per question. It speaks to the platform with plain requests, in the shapes
// `ctx.files` would wrap. Throwaway.
const FILES = "http://files.platform/files?path=", MB = 2 ** 20;
// 1 MiB that no compressor makes small, the same in every run; each MiB of a file has its number written over its start
const block = (() => { const b = new Uint8Array(MB); let x = 0x9e3779b9; for (let i = 0; i < MB; i++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; b[i] = x; } return b; })();
const mib = (n) => { const b = block.slice(); new DataView(b.buffer).setUint32(0, n); return b; };
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const counted = async (body, pace) => { const d = new crypto.DigestStream("SHA-256"), w = d.getWriter(); let n = 0, most = 0; const t0 = Date.now(); for await (const c of body) { n += c.byteLength; most = Math.max(most, c.byteLength); await w.write(c); if (pace) { const due = (n / pace) * 1000 - (Date.now() - t0); if (due > 1) await scheduler.wait(due); } } await w.close(); return { bytes: n, sha256: hex(await d.digest), most }; };
// a body made by the code piece by piece, its length told or not, stopped at `cut` MiB in one of two ways
function made(q) {
  const size = +q.get("mb") * MB + +(q.get("extra") ?? 0), cut = +(q.get("cut") ?? 0), pace = +(q.get("pace") ?? 0);
  const { readable, writable } = q.get("length") === "0" ? new IdentityTransformStream() : new FixedLengthStream(size), w = writable.getWriter();
  const done = (async () => { const t0 = Date.now(); for (let i = 0, n = 0; n < size; i++) { if (cut && i === cut) { if (q.get("way") === "close") return w.close(); return w.abort(new Error("the code gave up")); } const b = mib(i); await w.write(b.subarray(0, Math.min(MB, size - n))); n += MB; if (pace) { const due = (n / pace) * 1000 - (Date.now() - t0); if (due > 1) await scheduler.wait(due); } } await w.close(); })();
  done.catch(() => {}); return { readable, done };
}
const say = async (r) => ({ status: r.status, body: (await r.text()).slice(0, 400) });
export default {
  async fetch(req) {
    const q = new URL(req.url).searchParams, mode = q.get("mode"), path = q.get("path"), t0 = Date.now(), J = (o) => Response.json({ ms: Date.now() - t0, ...o });
    try {
      if (mode === "hello") return new Response("hi");
      if (mode === "write") { const m = made(q); const r = await fetch(FILES + path + "&" + (q.get("opts") ?? ""), { method: "PUT", body: m.readable }); return J(await say(r)); }
      // the same with a stream written the ordinary way, pulled by the runtime
      if (mode === "write-pull") { let i = 0; const n = +q.get("mb"); const r = await fetch(FILES + path, { method: "PUT", body: new ReadableStream({ pull(c) { if (i === n) return c.close(); c.enqueue(mib(i++)); } }) }); return J(await say(r)); }
      // small requests one after another, and a body made by the code while nothing else is asked
      if (mode === "ticks") { for (let i = 0; i < +q.get("n"); i++) { await (await fetch("http://files.platform/tick")).text(); await scheduler.wait(62); } return J({ status: 200 }); }
      // a changed rule: the platform's `write` reads the source itself and sends a mark after it only when it ended well
      if (mode === "write-marked") { const mark = crypto.randomUUID(), src = q.get("from") ? (await fetch(q.get("from"))).body : made(q).readable, { readable, writable } = new IdentityTransformStream();
        const sent = (async () => { const w = writable.getWriter(); try { for await (const c of src) await w.write(c); } catch (e) { w.abort(e).catch(() => {}); throw e; } await w.write(new TextEncoder().encode(mark)); await w.close(); })(); sent.catch(() => {});
        const r = await fetch(FILES + path, { method: "PUT", body: readable, headers: { "x-end-mark": mark } }); return J(await say(r)); }
      if (mode === "write-throws") { let i = 0; const r = await fetch(FILES + path, { method: "PUT", body: new ReadableStream({ pull(c) { if (i === 2) throw new Error("the source broke"); c.enqueue(mib(i++)); } }) }); return J(await say(r)); }
      // the whole file held by the code, then written
      if (mode === "write-bytes") { const n = +q.get("mb"), b = new Uint8Array(n * MB); for (let i = 0; i < n; i++) b.set(mib(i), i * MB); const r = await fetch(FILES + path, { method: "PUT", body: b }); return J(await say(r)); }
      if (mode === "read") { const r = await fetch(FILES + path + "&" + (q.get("opts") ?? "")); if (!r.ok) return J(await say(r)); return J({ status: r.status, length: r.headers.get("content-length"), size: +r.headers.get("x-size"), ...(await counted(r.body, +(q.get("pace") ?? 0))) }); }
      // two quicker ways to go through a file: handed on by the runtime, and read into a buffer of the code's own
      if (mode === "read-pipe") { const r = await fetch(FILES + path), d = new crypto.DigestStream("SHA-256"); await r.body.pipeTo(d); return J({ status: r.status, sha256: hex(await d.digest) }); }
      if (mode === "read-own") { const r = await fetch(FILES + path), d = new crypto.DigestStream("SHA-256"), w = d.getWriter(), rd = r.body.getReader({ mode: "byob" }); let b = new Uint8Array(65536), n = 0; for (;;) { const x = await rd.readAtLeast(65536, b); if (x.value) { n += x.value.byteLength; await w.write(x.value); b = new Uint8Array(x.value.buffer); } if (x.done) break; } await w.close(); return J({ status: r.status, bytes: n, sha256: hex(await d.digest) }); }
      if (mode === "read-bytes") { const r = await fetch(FILES + path), b = await r.arrayBuffer(); return J({ status: r.status, bytes: b.byteLength, sha256: hex(await crypto.subtle.digest("SHA-256", b)) }); }
      // an outside answer as the body of a write: the code never looks at a byte
      if (mode === "write-response") { const o = await fetch(q.get("from")); const r = await fetch(FILES + path, { method: "PUT", body: o.body }); return J({ told: o.headers.get("content-length"), ...(await say(r)) }); }

      // ---- a file sent to an outside service as a multipart form
      const to = q.get("to"), B = "----app-files-boundary", E = new TextEncoder();
      const head = E.encode(`--${B}\r\nContent-Disposition: form-data; name="messaging_product"\r\n\r\ndemo\r\n--${B}\r\nContent-Disposition: form-data; name="file"; filename="big.bin"\r\nContent-Type: application/octet-stream\r\n\r\n`), tail = E.encode(`\r\n--${B}--\r\n`);
      // the code joins three streams and tells the length
      if (mode === "send-stream") { const f = await fetch(FILES + path), n = +f.headers.get("x-size"); const { readable, writable } = q.get("length") === "0" ? new IdentityTransformStream() : new FixedLengthStream(head.length + n + tail.length);
        const pump = (async () => { let w = writable.getWriter(); await w.write(head); w.releaseLock(); await f.body.pipeTo(writable, { preventClose: true }); w = writable.getWriter(); await w.write(tail); await w.close(); })(); pump.catch(() => {});
        const r = await fetch(to, { method: "POST", headers: { "content-type": "multipart/form-data; boundary=" + B }, body: readable }); return J(await say(r)); }
      // what an author writes first: FormData with the file as a Blob
      if (mode === "send-form") { const f = await fetch(FILES + path), d = new FormData(); d.append("messaging_product", "demo"); d.append("file", await f.blob(), "big.bin"); const r = await fetch(to, { method: "POST", body: d }); return J(await say(r)); }
      // the code only names the file, and the server puts it in
      if (mode === "send-named") { const r = await fetch(to, { method: "POST", headers: { "x-platform-form": JSON.stringify([{ name: "messaging_product", value: "demo" }, { name: "file", filename: "big.bin", type: "application/octet-stream", file: path }]) } }); return J(await say(r)); }
      return new Response("?", { status: 400 });
    } catch (e) { return J({ status: 0, caught: String(e).slice(0, 300) }); }
  },
};
