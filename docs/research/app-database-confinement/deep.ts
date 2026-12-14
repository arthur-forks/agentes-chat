// Throwaway: one hostile text handed to the parser in a process of its own, so a crash is seen and not suffered.
import { allow } from "./allow";
const [kind, n] = [process.argv[2], Number(process.argv[3])];
const text =
  kind === "parens" ? `select ${"(".repeat(n)}1${")".repeat(n)}` :
  kind === "ors" ? `select 1 where ${Array.from({ length: n }, (_, i) => `a = ${i}`).join(" or ")}` :
  kind === "subselects" ? `select ${"(select ".repeat(n)}1${")".repeat(n)}` :
  kind === "long" ? `select '${"x".repeat(n)}'` :
  kind === "columns" ? `select ${Array.from({ length: n }, (_, i) => `c${i}`).join(", ")} from t` : "select 1";
const t0 = performance.now();
const v = await allow(text, "read", "app_a1");
console.log(JSON.stringify({ ms: Math.round(performance.now() - t0), bytes: text.length, ok: v.ok, reason: v.ok ? "" : v.reason.slice(0, 90), rss: Math.round(process.memoryUsage().rss / 1048576) }));
