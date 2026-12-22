// PROTOTYPE, throwaway. The page side of the bridge: what the host puts in every app page before the app's own code.
// It holds no secret and nothing outside trusts what it says: the host checks every message again.
(function () {
  var B = window.__app || {},
    n = 0,
    calls = {},
    watches = {},
    routeSubs = [];
  function post(m) {
    m.agentes = 1;
    try {
      var w = window.ReactNativeWebView;
      if (w) w.postMessage(JSON.stringify(m));
      else parent.postMessage(m, "*");
    } catch (_) {}
  }
  function fail(e) {
    var err = new Error((e && e.message) || "failed");
    err.code = (e && e.code) || "failed";
    return err;
  }
  function host(m) {
    if (!m || typeof m !== "object") return;
    if (m.theme) document.documentElement.dataset.theme = m.theme;
    if (typeof m.route === "string") {
      app.route = m.route;
      routeSubs.forEach(function (f) {
        f(m.route);
      });
    }
    if (m.reply !== undefined) {
      var c = calls[m.reply];
      if (c) {
        delete calls[m.reply];
        m.ok ? c.res(m.value) : c.rej(fail(m.error));
      }
    }
    if (m.data !== undefined && watches[m.data]) watches[m.data](m);
  }
  // The phone's web view has no parent to hear from: it calls this.
  window.__agentesHost = host;
  addEventListener("message", function (e) {
    if (e.source === parent && e.source !== window) host(e.data);
  });
  addEventListener("error", function (e) {
    post({ type: "error", message: String((e && e.message) || "").slice(0, 200) });
  });
  var app = (window.app = {
    caller: B.caller || null,
    route: B.route || "/",
    locale: B.locale || "en",
    /** One tool of the app, once. Rejects with an Error that has a `code`. */
    call: function (tool, input) {
      var id = "c" + ++n;
      return new Promise(function (res, rej) {
        calls[id] = { res: res, rej: rej };
        post({ type: "call", id: id, tool: String(tool), input: input || {} });
      });
    },
    /**
     * A read kept fresh: `fn` hears loading, then slow after 2 s with no answer, then ok or error, and ok again
     * whenever the app's data changes. Returns the stop.
     */
    watch: function (tool, input, fn) {
      var id = "w" + ++n,
        slow;
      function start() {
        fn({ status: "loading" });
        clearTimeout(slow);
        slow = setTimeout(function () {
          fn({ status: "slow" });
        }, 2000);
        post({ type: "watch", id: id, tool: String(tool), input: input || {} });
      }
      watches[id] = function (m) {
        clearTimeout(slow);
        if (m.error) fn({ status: "error", error: fail(m.error), retry: start });
        else fn({ status: "ok", data: m.value });
      };
      start();
      return function () {
        clearTimeout(slow);
        delete watches[id];
        post({ type: "unwatch", id: id });
      };
    },
    /** Asks the host to move. The host owns the address; the page hears the new route back. */
    go: function (path) {
      post({ type: "go", path: String(path) });
    },
    /** Steps back: the host pops the route it kept, or lands on `fallback` when the page was opened straight here. */
    back: function (fallback) {
      if (B.webBack) return history.back();
      post({ type: "back", fallback: String(fallback || "/") });
    },
    onRoute: function (f) {
      routeSubs.push(f);
      f(app.route);
      return function () {
        routeSubs = routeSubs.filter(function (x) {
          return x !== f;
        });
      };
    },
  });
  document.documentElement.dataset.theme = B.theme || "light";
  addEventListener("DOMContentLoaded", function () {
    post({ type: "ready", wire: 1 });
  });
})();
