// Throwaway: a file sent as a stream, in the shape the runner's two processes would send one. Not product code.
//   put <url> <argv as JSON>: this process (root's side, which holds the computer's token) starts the command given
//     (the file read as its owner, through that user's launcher) and sends what it prints as the body of one PUT,
//     piece by piece as it arrives: the file is never whole in either process.
//   get <url> <file>: the other way, one GET written to a file piece by piece.
// Its one line of output: the time, the bytes, this process's highest memory, and what the other end answered.
import { createWriteStream, readFileSync } from "node:fs";

const [mode, url, last] = process.argv.slice(2) as [string, string, string];
const tls = { ca: readFileSync("/certs/ca.crt", "utf8") };
const peak = () => Number(/VmHWM:\s+(\d+) kB/.exec(readFileSync("/proc/self/status", "utf8"))?.[1] ?? 0) * 1024;
const t0 = performance.now();
if (mode === "put") {
  const argv = JSON.parse(last) as { argv: string[]; env: Record<string, string> };
  const child = Bun.spawn(argv.argv, { env: argv.env, stdout: "pipe", stderr: "ignore" });
  let bytes = 0;
  const counted = child.stdout.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(piece, c) {
        bytes += piece.length;
        c.enqueue(piece);
      },
    }),
  );
  const res = await fetch(url, { method: "PUT", body: counted, tls } as RequestInit);
  const answer = await res.json().catch(() => null);
  console.log(JSON.stringify({ ms: performance.now() - t0, bytes, peak: peak(), status: res.status, answer }));
} else {
  const res = await fetch(url, { tls } as RequestInit);
  const out = createWriteStream(last);
  let bytes = 0;
  for await (const piece of res.body as unknown as AsyncIterable<Uint8Array>) {
    bytes += piece.length;
    if (!out.write(piece)) await new Promise((resolve) => out.once("drain", resolve));
  }
  await new Promise((resolve) => out.end(resolve));
  console.log(JSON.stringify({ ms: performance.now() - t0, bytes, peak: peak(), status: res.status }));
}
