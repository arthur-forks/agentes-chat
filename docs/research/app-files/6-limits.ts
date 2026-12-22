// The 256 MiB limit of a file: refused from its size before a byte is read when the size is told, stopped at the line
// when it is not, and nothing left either way. And 256 MiB exactly goes through.
import { call, done, health, MB, must, op, row, say, start, title } from "./lib";
await health("server", 8080); await health("sandbox", 8081); await op("setup"); const L = 256;
for (const store of ["folder", "bucket"]) for (const how of ["copy", "http"]) {
  await op("set", { store }); await op("sweep"); await start(how); title(`${store}, ${how}, 5 runs`);
  for (const [name, mb, extra, length] of [["256 MiB exactly, length told", L, 0, 1], ["one byte over, length told", L, 1, 1], ["one byte over, length not told", L, 1, 0], ["400 MiB, length told", 400, 0, 1], ["400 MiB, length not told", 400, 0, 0]] as const) {
    const fits = mb === L && !extra, heard = new Map<string, number>(), got: number[] = [];
    await op("seed", { path: "l/old.bin", bytes: 3 * MB }); const old = (await op("sha", { path: "l/old.bin" })).sha256;
    await row(name, ["app", "supervisor", "server"], async () => { const r = await call({ app: "a", mode: "write", path: "l/old.bin", mb, extra, length }); const k = `${r.status}${r.caught ? " " + r.caught : r.status === 200 ? "" : " " + (r.body ?? "")}`.slice(0, 110); heard.set(k, (heard.get(k) ?? 0) + 1); got.push((await op("last")).got); }, { reps: 5 });
    say("    the code hears", [...heard].map(([k, n]) => `${n}: ${k}`).join(" | ")); say("    bytes the server read", `${(Math.min(...got) / MB).toFixed(1)} to ${(Math.max(...got) / MB).toFixed(1)} MiB`);
    const kept = (await op("sha", { path: "l/old.bin" }))?.sha256 === old, left = await op("left"); say("    the file that was there; left lying about", `${kept ? "kept" : "replaced"}; ${left.length ? left.join(", ") : "nothing"}`); must(kept === !fits, name + ": the old file"); must(!left.length, name + ": something left");
  }
}
done();
