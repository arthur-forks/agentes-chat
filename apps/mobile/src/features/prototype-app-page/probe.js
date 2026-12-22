// PROTOTYPE, throwaway. Runs last in the page: tells the phone app when the page painted, what the keyboard and the
// safe areas did to it, and draws a dialog of the page's own that asks the host to dim its bar.
(function () {
  var T = window.__t;
  T.p1 = performance.now();
  function post(m) {
    m.agentes = 1;
    try {
      window.ReactNativeWebView.postMessage(JSON.stringify(m));
    } catch (_) {}
  }
  function env() {
    var d = document.createElement("div");
    d.style.cssText =
      "position:fixed;visibility:hidden;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)";
    document.body.appendChild(d);
    var c = getComputedStyle(d);
    var r = [c.paddingTop, c.paddingRight, c.paddingBottom, c.paddingLeft];
    d.remove();
    return r;
  }
  function field() {
    var a = document.activeElement;
    if (!a || a === document.body || !a.getBoundingClientRect) return null;
    var r = a.getBoundingClientRect();
    return [a.tagName, Math.round(r.top), Math.round(r.bottom), getComputedStyle(a).fontSize];
  }
  function size(why) {
    var v = window.visualViewport;
    post({
      type: "probe",
      why: why,
      inner: [innerWidth, innerHeight],
      vv: v ? [Math.round(v.width), Math.round(v.height), Math.round(v.offsetTop), Math.round(v.offsetLeft)] : null,
      scale: v ? Math.round(v.scale * 1000) / 1000 : null,
      env: env(),
      dpr: devicePixelRatio,
      field: field(),
    });
  }
  var boot = window.__app || {};
  function inset(i) {
    document.documentElement.style.setProperty("--inset-bottom", i.bottom + "px");
  }
  if (boot.inset) inset(boot.inset);
  var dialog = null;
  var heard = window.__agentesHost;
  window.__agentesHost = function (m) {
    if (m && m.inset) inset(m.inset);
    if (m && m.undim && dialog) {
      dialog.remove();
      dialog = null;
      post({ type: "dim", on: false });
    }
    heard(m);
  };
  requestAnimationFrame(function () {
    requestAnimationFrame(function () {
      T.paint = performance.now();
      post({ type: "probe", why: "painted", t: T });
      size("start");
    });
  });
  var mo = new MutationObserver(function () {
    if (!document.querySelector(".ap-row")) return;
    mo.disconnect();
    requestAnimationFrame(function () {
      post({ type: "probe", why: "rows", at: performance.now(), o: performance.timeOrigin });
    });
  });
  mo.observe(document.documentElement, { childList: true, subtree: true });
  addEventListener("resize", function () {
    size("resize");
  });
  if (window.visualViewport)
    visualViewport.addEventListener("resize", function () {
      size("vv");
    });
  addEventListener("focusin", function () {
    setTimeout(function () {
      size("focusin");
    }, 700);
  });
  var b = document.createElement("button");
  b.textContent = "Dialog";
  b.className = "ap-sm";
  b.setAttribute("data-dialog", "");
  b.style.cssText = "position:fixed;left:50%;transform:translateX(-50%);top:2px;z-index:9;min-height:24px;opacity:.7";
  b.onclick = function () {
    var s = document.createElement("div");
    s.style.cssText = "position:fixed;inset:0;z-index:10;background:rgba(0,0,0,.4);display:grid;place-items:center";
    s.innerHTML =
      '<div style="background:var(--raised);padding:20px;border-radius:16px;min-width:240px"><b>A dialog of the page</b><p style="margin:8px 0 16px">The bar above dims with it.</p><button data-lead>Got it</button></div>';
    s.querySelector("button").onclick = function () {
      s.remove();
      dialog = null;
      post({ type: "dim", on: false });
    };
    document.body.appendChild(s);
    dialog = s;
    post({ type: "dim", on: true });
  };
  document.body.appendChild(b);
})();
