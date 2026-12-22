// send.ts <file> <address>   The computer's side: a finished download sent to the app's files as a stream.
const f = Bun.file(process.argv[2]), t = performance.now(); const r = await fetch(process.argv[3], { method: "PUT", body: f.stream(), headers: { "content-length": String(f.size), "x-size": String(f.size) }, duplex: "half" } as RequestInit);
console.log(JSON.stringify({ ms: performance.now() - t, status: r.status, ...(await r.json()) }));
