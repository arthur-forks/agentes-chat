// A copy inside the store: does it move bytes or make a reference? Time, what it adds to the disk, and what passes
// through the server's own network. On a folder (this machine's file system, and one that can share blocks) and a bucket.
import { box, done, health, MB, med, must, op, row, say, sh, title, REPS, pids } from "./lib";
import { readFileSync } from "node:fs";
await health("server", 8080); await op("setup"); const sizes = (process.env.SIZES ?? "100,256").split(",").map(Number), few = Math.max(5, Math.min(7, REPS));
const vol = (n: string) => sh("docker", "volume", "inspect", "-f", "{{.Mountpoint}}", box(n)), free = (dir: string) => { sh("sync"); const [a] = sh("df", "-B1", "--output=used", dir).split("\n").slice(-1); return +a; };
const net = (n: string) => { try { return readFileSync(`/proc/${pids()[n]}/net/dev`, "utf8").split("\n").filter((l) => /eth/.test(l)).reduce((s, l) => { const f = l.trim().split(/[\s:]+/); return s + +f[1] + +f[9]; }, 0); } catch { return NaN; } };
async function one(name: string, dir: string, mb: number, copy: () => Promise<any>, store: string) { const grown: number[] = [], moved: number[] = []; await row(name, ["server", ...(store === "bucket" ? ["bucket"] : [])], async () => { const r = await copy(); must(!r?.failed, name + ": " + r?.failed); }, { reps: few, mb, before: async () => { await op("del", { path: "c/to.bin" }); if (moved.length < few) { grown.push(-free(dir)); moved.push(-net("server")); const g = grown.length - 1; await copy(); grown[g] += free(dir); moved[g] += net("server"); await op("del", { path: "c/to.bin" }); } } }); say("    added to the disk; through the server's network", `${(med(grown) / MB).toFixed(1)} MiB; ${(med(moved) / MB).toFixed(1)} MiB`); }
for (const mb of sizes) {
  await op("set", { store: "folder" }); await op("seed", { path: "c/from.bin", bytes: mb * MB }); const v = vol("files"); const fs = sh("df", "--output=fstype", v).split("\n").at(-1); title(`folder on ${fs}, ${mb} MiB, ${few} runs`);
  await one("copy", v, mb, () => op("copy", { from: "c/from.bin", to: "c/to.bin" }), "folder"); await one("copy that shares blocks where the file system can", v, mb, () => op("copy", { from: "c/from.bin", to: "c/to.bin", how: "ask" }), "folder");
  const f = await op("copy", { from: "c/from.bin", to: "c/to.bin", how: "reflink" }); say("can this file system share blocks?", f?.failed ? "no: " + f.failed.slice(0, 80) : "yes"); await one("a second name for the same file (hard link)", v, mb, () => op("copy", { from: "c/from.bin", to: "c/to.bin", how: "link" }), "folder");
  if (process.env.ONLY_FOLDER) continue;
  await op("set", { store: "bucket" }); await op("seed", { path: "c/from.bin", bytes: mb * MB }); const b = vol("bucket"); title(`bucket (MinIO), ${mb} MiB, ${few} runs`);
  await one("the bucket copies (CopyObject)", b, mb, () => op("copy", { from: "c/from.bin", to: "c/to.bin" }), "bucket"); await one("the server carries the bytes", b, mb, () => op("across", { a: "bucket", b: "bucket", from: "c/from.bin", to: "c/to.bin" }), "bucket"); await one("from the bucket to a folder, by the server", v, mb, () => op("across", { a: "bucket", b: "folder", from: "c/from.bin", to: "c/to.bin" }), "bucket");
}
done();
