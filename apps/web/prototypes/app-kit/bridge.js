// PROTOTYPE, throwaway. The page side of the bridge: what the host writes into every app page before the kit and the
// app's own code. It holds no secret and nothing outside trusts what it says: the host checks every message again.
// Over the first bridge prototype it adds `open`, the lookup, the dim request, `review`, `back`, the bottom inset and
// the app's standing (live or paused). Every wire name here is a prototype's choice.
(() => {
  const B = window.__app || {};
  let n = 0;
  const calls = {};
  const watches = {};
  const subs = {};
  const emit = (name, value) => (subs[name] || []).slice().forEach((f) => f(value));
  const post = (m) => {
    m.agentes = 1;
    try {
      const w = window.ReactNativeWebView;
      if (w) w.postMessage(JSON.stringify(m));
      else parent.postMessage(m, "*");
    } catch (_) {}
  };
  const fail = (e) => {
    const err = new Error((e && e.message) || "failed");
    err.code = (e && e.code) || "failed";
    if (e && e.what) err.what = e.what;
    return err;
  };
  const ask = (m) => {
    const id = `c${++n}`;
    return new Promise((res, rej) => {
      calls[id] = { res, rej };
      post({ ...m, id });
    });
  };
  // An opaque origin has no storage: reading it throws. In-memory stand-ins, as live blocks get.
  for (const name of ["localStorage", "sessionStorage"]) {
    try {
      void window[name].length;
    } catch (_) {
      const mem = {};
      Object.defineProperty(window, name, {
        value: {
          getItem: (k) => (k in mem ? mem[k] : null),
          setItem: (k, v) => void (mem[k] = String(v)),
          removeItem: (k) => void delete mem[k],
          clear: () => Object.keys(mem).forEach((k) => delete mem[k]),
          key: (i) => Object.keys(mem)[i] ?? null,
          get length() {
            return Object.keys(mem).length;
          },
        },
      });
    }
  }
  const host = (m) => {
    if (!m || typeof m !== "object") return;
    if (m.theme) document.documentElement.dataset.theme = m.theme;
    if (typeof m.route === "string") {
      app.route = m.route;
      emit("route", m.route);
    }
    if (m.inset) {
      app.inset = m.inset;
      document.documentElement.style.setProperty("--ak-inset-bottom", `${Number(m.inset.bottom) || 0}px`);
      emit("inset", m.inset);
    }
    if (m.standing) {
      app.standing = m.standing;
      emit("standing", m.standing);
    }
    // The host cleared the dim itself (Escape, a click on the dimmed part, leaving the app).
    if (m.dim === false) emit("undim");
    if (m.reply !== undefined) {
      const c = calls[m.reply];
      if (c) {
        delete calls[m.reply];
        m.ok ? c.res(m.value) : c.rej(fail(m.error));
      }
    }
    if (m.data !== undefined && watches[m.data]) watches[m.data](m);
    // Marking an element: the host says which elements to follow and whether a press picks one. The page answers with
    // places and a few words, never with what it holds.
    if (m.mark && typeof m.mark === "object") {
      if (Array.isArray(m.mark.track)) tracked = m.mark.track.slice(0, 200);
      if ("mode" in m.mark) {
        picking = m.mark.mode === "pick";
        root.style.cursor = picking ? "crosshair" : "";
        if (!picking) post({ type: "rects", hover: null });
      }
      if (typeof m.mark.reveal === "string") {
        const el = find(m.mark.reveal);
        if (el) el.scrollIntoView({ block: "center" });
      }
      soon();
    }
    // PROTOTYPE only, for taking pictures: press something in the page from outside. Not part of any bridge.
    if (typeof m.poke === "string") {
      const typed = /^type:(.+?)::(.*)$/.exec(m.poke);
      const key = /^key:(\w+)$/.exec(m.poke);
      if (key) {
        (document.activeElement || document.body).dispatchEvent(new KeyboardEvent("keydown", { key: key[1], bubbles: true, cancelable: true }));
      } else if (typed) {
        const field = document.querySelector(typed[1]);
        if (field) {
          const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          Object.getOwnPropertyDescriptor(proto, "value").set.call(field, typed[2]);
          field.dispatchEvent(new Event("input", { bubbles: true }));
        }
      } else {
        const el = document.querySelector(m.poke);
        if (el) {
          el.focus?.();
          for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"])
            el.dispatchEvent(new (type.startsWith("pointer") ? PointerEvent : MouseEvent)(type, { bubbles: true, cancelable: true, button: 0, pointerType: "mouse" }));
        }
      }
    }
  };
  // ---- Marks: where the elements the host follows are now, and the one the person pressed while picking ----
  let tracked = [];
  let picking = false;
  let due = false;
  const find = (sel) => {
    try {
      return document.querySelector(sel);
    } catch (_) {
      return null;
    }
  };
  const boxOf = (el) => {
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
  };
  // A path of tags and their order from the page's root: enough to find the element again while the page stands.
  const pathOf = (el) => {
    const parts = [];
    for (let e = el; e && e.id !== "ak-root" && e !== document.body && parts.length < 24; e = e.parentElement) {
      const same = e.parentElement ? [...e.parentElement.children].filter((c) => c.tagName === e.tagName) : [e];
      parts.unshift(`${e.tagName.toLowerCase()}:nth-of-type(${same.indexOf(e) + 1})`);
    }
    return `#ak-root > ${parts.join(" > ")}`;
  };
  const report = () => {
    due = false;
    post({
      type: "rects",
      view: { w: innerWidth, h: innerHeight },
      rects: tracked.map((t) => {
        const el = find(t.sel);
        const box = el && boxOf(el);
        return box && box.w > 0 ? { id: t.id, ...box } : { id: t.id, gone: true };
      }),
    });
  };
  const soon = () => {
    if (due || !tracked.length) return;
    due = true;
    requestAnimationFrame(report);
  };
  addEventListener("scroll", soon, true);
  addEventListener("resize", soon);
  addEventListener("DOMContentLoaded", () => new MutationObserver(soon).observe(document.body, { childList: true, subtree: true }));
  addEventListener(
    "pointermove",
    (e) => {
      if (picking && e.target instanceof Element) post({ type: "rects", hover: boxOf(e.target) });
    },
    true,
  );
  addEventListener(
    "click",
    (e) => {
      if (!picking || !(e.target instanceof Element)) return;
      e.preventDefault();
      e.stopPropagation();
      post({ type: "marked", sel: pathOf(e.target), text: String(e.target.textContent || "").trim().slice(0, 120), ...boxOf(e.target) });
    },
    true,
  );
  // The phone's web view has no parent to hear from: it calls this.
  window.__agentesHost = host;
  addEventListener("message", (e) => {
    if (e.source === parent && e.source !== window) host(e.data);
  });
  addEventListener("error", (e) => post({ type: "error", kind: "uncaught", message: String((e && e.message) || "").slice(0, 200), stack: String((e && e.error && e.error.stack) || "").slice(0, 2000) }));
  const app = (window.app = {
    caller: B.caller || null,
    route: B.route || "/",
    locale: B.locale || "en",
    words: B.words || {},
    inset: B.inset || { bottom: 0 },
    standing: B.standing || { state: "live" },
    /** One tool of the app, once. Rejects with an Error that has a `code`. */
    call: (tool, input) => ask({ type: "call", tool: String(tool), input: input || {} }),
    /**
     * A read kept fresh: `fn` hears loading, then slow after 2 s with no answer, then ok or error, and ok again
     * whenever the answer changes. Returns the stop.
     */
    watch: (tool, input, fn) => {
      const id = `w${++n}`;
      let slow;
      const start = () => {
        fn({ status: "loading" });
        clearTimeout(slow);
        slow = setTimeout(() => fn({ status: "slow" }), 2000);
        post({ type: "watch", id, tool: String(tool), input: input || {} });
      };
      watches[id] = (m) => {
        clearTimeout(slow);
        if (m.error) fn({ status: "error", error: fail(m.error), retry: start });
        else fn({ status: "ok", data: m.value });
      };
      start();
      return () => {
        clearTimeout(slow);
        delete watches[id];
        post({ type: "unwatch", id });
      };
    },
    /** Asks the host to move. The host owns the address; the page hears the new route back. */
    go: (path) => post({ type: "go", path: String(path) }),
    /** One step back inside the app, to `fallback` when there is nothing under this route. */
    back: (fallback) => post({ type: "back", fallback: String(fallback || "/") }),
    /** Opens a workspace thing in the product, under the person's own access. */
    open: (kind, id) => post({ type: "open", kind: String(kind), id: String(id) }),
    /** The kit's only: names and pictures for ids, or the people of the app's audience. */
    lookup: (things) => ask({ type: "lookup", things }),
    people: (query) => ask({ type: "lookup", people: String(query || "") }),
    /** The kit's only: a dialog opened or closed. */
    dim: (on) => post({ type: "dim", on: Boolean(on) }),
    /** The kit's only: asks the host to show its "Review" card for what was not lent. */
    review: (what) => post({ type: "review", what: String(what || "") }),
    on: (name, f) => {
      (subs[name] = subs[name] || []).push(f);
      return () => {
        subs[name] = subs[name].filter((x) => x !== f);
      };
    },
  });
  const root = document.documentElement;
  root.dataset.theme = B.theme || "light";
  root.lang = app.locale;
  root.dir = B.dir || "ltr";
  root.style.setProperty("--ak-inset-bottom", `${Number(app.inset.bottom) || 0}px`);
  addEventListener("DOMContentLoaded", () => post({ type: "ready" }));
})();
