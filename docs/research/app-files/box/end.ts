// What the wire carries when a body made by the code ends in each way: the last bytes a listener on the app's way out
// reads, with the key's two workers in between and without. Run inside the sandbox's container.
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { bare, caged, config } from "./cage";
for (const gate of [true, false]) {
  const dir = "/tmp/p/end-" + gate, key = "k".repeat(40); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true }); copyFileSync("/bench/box/app.js", dir + "/app.js"); writeFileSync(dir + "/config.capnp", gate ? config(dir, key, 192) : bare(dir, 192));
  // every connection is kept apart, and its message is read as HTTP says
  type Seen = { head: string; body: number; end: string }; let seen: Seen[] = [], heard: (() => void) | undefined;
  const s = net.createServer({ allowHalfOpen: true }, (c) => { const x: Seen = { head: "", body: 0, end: "still open" }; seen.push(x); let b = Buffer.alloc(0), left = -1;
    const finish = (h: string) => { x.end = h; c.write("HTTP/1.1 200 OK\r\ncontent-length: 2\r\nconnection: close\r\n\r\nok"); heard?.(); };
    c.on("data", (d) => { b = Buffer.concat([b, d]);
      if (!x.head) { const i = b.indexOf("\r\n\r\n"); if (i < 0) return; x.head = b.subarray(0, i).toString(); b = b.subarray(i + 4); }
      const told = /content-length: (\d+)/i.exec(x.head); if (told) { x.body += b.length; b = Buffer.alloc(0); if (x.body === +told[1]) finish("all the bytes promised"); return; }
      for (;;) { if (left < 0) { const i = b.indexOf("\r\n"); if (i < 0) return; left = parseInt(b.subarray(0, i).toString(), 16); b = b.subarray(i + 2); if (!left) return finish("the closing chunk"); } if (b.length < left + 2) return; x.body += left; b = b.subarray(left + 2); left = -1; } });
    c.on("end", () => { if (x.end === "still open") x.end = "the connection closed, unfinished"; heard?.(); c.end(); }); c.on("error", () => { x.end += " (reset)"; heard?.(); }); }); s.listen(dir + "/out.sock");
  const p = spawn(caged(dir)[0], caged(dir).slice(1), { stdio: "ignore" }); while (!existsSync(dir + "/app.sock")) await Bun.sleep(5); await Bun.sleep(100);
  for (const [name, q] of [["abort, length not told", "length=0&cut=2&way=abort"], ["abort, length told", "length=1&cut=2&way=abort"], ["a pulled stream that throws", "pull=1"], ["closed early, length told", "length=1&cut=2&way=close"], ["whole, length not told", "length=0"]]) {
    seen = []; const wait = new Promise<void>((r) => { heard = r; setTimeout(r, 1500); }); const r = await fetch(`http://app/?mode=${q.includes("pull") ? "write-throws" : "write"}&path=x&mb=4&${q}`, { unix: dir + "/app.sock", headers: { "x-key": key }, signal: AbortSignal.timeout(3000) } as RequestInit).then((x) => x.text(), (e) => "no answer " + e.name); await wait;
    await Bun.sleep(300); for (const x of seen) console.log(`${gate ? "with the key " : "without a key"} ${name.padEnd(28)} ${/content-length: \d+/i.exec(x.head)?.[0] ?? "chunked"}; ${x.body} bytes; ${x.end}${seen.length > 1 ? ` [one of ${seen.length} connections]` : ""}; the code got ${r.slice(0, 120)}`);
  }
  p.kill("SIGKILL"); s.close();
}
process.exit(0);
