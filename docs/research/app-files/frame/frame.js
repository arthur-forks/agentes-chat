// The app's page inside the sealed frame. It only answers the host and reports what a person does in it.
const tell = (m, t) => parent.postMessage(m, "*", t ?? []), show = (src) => new Promise((done) => { const i = new Image(), t = performance.now(); let loaded = 0; const end = (ok, why) => done({ ok, why, loaded, w: i.naturalWidth, h: i.naturalHeight, ms: performance.now() - t }); i.onload = () => { loaded = performance.now() - t; i.decode().then(() => end(true), (e) => end(false, "decode: " + e.name)); }; i.onerror = () => end(false, "did not load"); setTimeout(() => end(false, loaded ? "loaded, and decode never answered" : "nothing in 4 s"), 4000); i.src = src; document.getElementById("pics").append(i); });
addEventListener("message", async (e) => { const m = e.data; let r;
  try {
    if (m.do === "url") r = await show(m.url);
    if (m.do === "blob") { const u = URL.createObjectURL(m.blob); r = { ...(await show(u)), got: m.blob.size }; }
    if (m.do === "bytes") r = { ...(await show(URL.createObjectURL(new Blob([m.bytes], { type: m.type })))), got: m.bytes.byteLength };
    if (m.do === "clear") { document.getElementById("pics").textContent = ""; r = {}; }
    if (m.do === "tries") { r = { origin: location.origin, clipboard: typeof navigator.clipboard, read: await Promise.resolve().then(() => navigator.clipboard.read()).then(() => "read", (x) => x.name), mic: await Promise.resolve().then(() => navigator.mediaDevices.getUserMedia({ audio: true })).then(() => "heard", (x) => x.name), fetch: await fetch("http://127.0.0.1:8300/").then(() => "went out", (x) => x.name), recorder: typeof MediaRecorder }; }
  } catch (x) { r = { ok: false, error: String(x).slice(0, 120) }; }
  tell({ re: m.id, r }); });
for (const id of ["open", "download", "pick", "start"]) document.getElementById(id).onclick = () => tell({ ask: id });
document.getElementById("self").onclick = () => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["made in the frame"])); a.download = "self.txt"; document.body.append(a); a.click(); tell({ ask: "self" }); };
document.getElementById("pop").onclick = () => { let w, threw; try { w = open("about:blank"); } catch (e) { threw = e.name; } tell({ ask: "pop", opened: !!w, threw }); };
const give = (how, d) => { const files = [...d.files], types = [...d.types]; tell({ ask: "file", how, types, at: Date.now(), files: files.map((f) => ({ name: f.name, type: f.type, size: f.size })), blobs: files }); };
addEventListener("paste", (e) => { e.preventDefault(); give("paste", e.clipboardData); }); addEventListener("dragover", (e) => e.preventDefault()); addEventListener("drop", (e) => { e.preventDefault(); give("drop", e.dataTransfer); });
// a drop made by a script, with a real File in it: no driver drags a file in from the desktop
document.getElementById("drop").onclick = () => { const d = new DataTransfer(); d.items.add(new File([new Uint8Array(3e6).fill(5)], "photo.png", { type: "image/png" })); document.body.dispatchEvent(new DragEvent("drop", { dataTransfer: d, bubbles: true, cancelable: true })); };
tell({ ask: "ready" });
