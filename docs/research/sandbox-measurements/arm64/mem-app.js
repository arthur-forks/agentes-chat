// One app for the memory limits: fills typed arrays or V8's heap, in several shapes, and says how far it got.
const kept = [];
export default { async fetch(req) {
  const q = new URL(req.url).searchParams, mode = q.get("mode"), mb = +(q.get("mb") ?? 1e6);
  if (mode === "hello") return new Response("hi " + q.get("id"));
  let n = 0;
  try {
    if (mode === "typed") { const step = +(q.get("step") ?? 16); while (n < mb) { kept.push(new Uint8Array(step * 2 ** 20).fill(1)); n += step; } }
    // each round is about one MB of heap: V8 keeps a pointer, and a small number, in 4 bytes here
    if (mode === "arrays") while (n < mb) { const a = new Array(262144); for (let i = 0; i < a.length; i++) a[i] = i; kept.push(a); n++; }
    if (mode === "objects") while (n < mb) { const a = []; for (let i = 0; i < 26000; i++) a.push({ id: i, on: true, next: { id: i } }); kept.push(a); n++; }
    if (mode === "strings") while (n < mb) { for (let i = 0; i < 1000; i++) kept.push(String(n * 1000 + i).padStart(1040, "x")); n++; }
  } catch (e) { return new Response("caught at " + n + " MB: " + e); }
  return new Response("held " + n + " MB");
} };
