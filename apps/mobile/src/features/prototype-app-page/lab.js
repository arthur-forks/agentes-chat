// PROTOTYPE, throwaway. Drawn over the page when the link says `lab=1`: what an app's page does with files, sound and
// copying through the host, and what it tries by itself. The message names are this prototype's own guesses.
(function () {
  var B = window.__app || {};
  function post(m) {
    m.agentes = 1;
    try {
      window.ReactNativeWebView.postMessage(JSON.stringify(m));
    } catch (_) {}
  }
  function said(what, value) {
    post({ type: "lab", what: what, value: value });
    out.textContent = what + ": " + (typeof value === "string" ? value : JSON.stringify(value)) + "\n" + out.textContent;
  }
  function words(e) {
    return e ? (e.name || "Error") + ": " + (e.message || e) : "none";
  }
  // The app's routes as entries of the web view's own history, for the system's swipe inside the web view (`back=web`).
  if (B.webBack) {
    var depth = 0;
    var heard0 = window.__agentesHost;
    window.__agentesHost = function (m) {
      if (m && typeof m.route === "string" && m.forward) {
        depth++;
        try {
          history.pushState({ depth: depth }, "");
          post({ type: "lab", what: "history", value: { pushed: depth, length: history.length } });
        } catch (e) {
          post({ type: "lab", what: "history", value: words(e) });
        }
      }
      heard0(m);
    };
    addEventListener("popstate", function (e) {
      depth = (e.state && e.state.depth) || 0;
      post({ type: "back", fallback: "/", by: "popstate" });
    });
  }
  if (!B.lab) return;
  var root = document.createElement("div");
  root.style.cssText =
    "position:fixed;inset:0;z-index:5;background:var(--well);color:var(--ink);overflow:auto;padding:16px 16px calc(16px + var(--inset-bottom,0px));font-size:13px;line-height:18px;display:flex;flex-direction:column;gap:10px";
  var pics = document.createElement("div");
  pics.style.cssText = "display:flex;gap:8px";
  root.appendChild(pics);
  var grid = document.createElement("div");
  grid.style.cssText = "display:flex;flex-wrap:wrap;gap:6px";
  root.appendChild(grid);
  // A table wider than the page: a sideways drag over it scrolls it, or takes the screen back.
  var wide = document.createElement("div");
  wide.id = "wide";
  wide.style.cssText = "overflow-x:auto;border:1px solid var(--line2);border-radius:10px;flex:none";
  wide.innerHTML =
    '<div style="display:flex;width:1200px">' +
    Array.from({ length: 12 }, function (_, i) {
      return '<div style="width:100px;padding:14px 10px;border-right:1px solid var(--line)">Column ' + (i + 1) + "</div>";
    }).join("") +
    "</div>";
  root.appendChild(wide);
  var typed = document.createElement("input");
  typed.className = "ac-in";
  typed.setAttribute("aria-label", "Typed before");
  typed.value = "typed before the picker opened";
  root.appendChild(typed);
  var out = document.createElement("pre");
  out.style.cssText = "margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font:11px/15px ui-monospace,monospace;color:var(--muted)";
  root.appendChild(out);
  document.body.appendChild(root);
  function button(label, run) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "ap-sm";
    b.textContent = label;
    b.onclick = run;
    grid.appendChild(b);
  }
  button("Pick a file", function () {
    post({ type: "pick", from: "files" });
  });
  button("Pick a photo", function () {
    post({ type: "pick", from: "photos" });
  });
  button("Open it", function () {
    post({ type: "view" });
  });
  button("Play Ogg", function () {
    post({ type: "play", what: "ogg" });
  });
  button("Play AAC", function () {
    post({ type: "play", what: "m4a" });
  });
  button("Record", function () {
    post({ type: "record" });
  });
  button("Host copy", function () {
    post({ type: "copy", text: "copied by the host" });
  });
  button("Clipboard API", function () {
    if (!navigator.clipboard) return said("clipboard-api", "no navigator.clipboard");
    navigator.clipboard.writeText("copied by the clipboard api").then(
      function () {
        said("clipboard-api", "ok");
        post({ type: "pasted" });
      },
      function (e) {
        said("clipboard-api", words(e));
      },
    );
  });
  button("execCommand", function () {
    var t = document.createElement("textarea");
    t.value = "copied by execCommand";
    t.style.cssText = "position:fixed;opacity:0";
    root.appendChild(t);
    t.select();
    var ok = false;
    try {
      ok = document.execCommand("copy");
    } catch (e) {
      said("exec-command", words(e));
    }
    t.remove();
    said("exec-command", ok);
    post({ type: "pasted" });
  });
  var input = document.createElement("input");
  input.type = "file";
  input.style.display = "none";
  input.onchange = function () {
    var f = input.files && input.files[0];
    said("own-input", f ? { name: f.name, size: f.size, type: f.type } : "nothing");
  };
  root.appendChild(input);
  button("Own file input", function () {
    input.click();
  });
  var settled;
  wide.addEventListener("scroll", function () {
    clearTimeout(settled);
    settled = setTimeout(function () {
      said("table-scrolled", Math.round(wide.scrollLeft));
    }, 250);
  });
  function show(mime, base64) {
    var t0 = performance.now();
    var raw = atob(base64);
    var bytes = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    var url = URL.createObjectURL(new Blob([bytes], { type: mime }));
    var img = new Image();
    img.style.cssText = "width:50%;min-width:0;border-radius:10px;display:block";
    img.onload = function () {
      said("blob-picture", {
        mime: mime,
        url: url.slice(0, 14),
        bytes: bytes.length,
        natural: [img.naturalWidth, img.naturalHeight],
        ms: Math.round(performance.now() - t0),
      });
      URL.revokeObjectURL(url);
    };
    img.onerror = function () {
      said("blob-picture", { mime: mime, url: url.slice(0, 14), failed: true });
    };
    img.src = url;
    pics.appendChild(img);
  }
  var heard = window.__agentesHost;
  window.__agentesHost = function (m) {
    if (m && m.picture) return show(m.picture.mime, m.picture.base64);
    if (m && m.told) return said(m.told, m.value);
    if (m && m.ask === "alive")
      return said("alive", { sinceStart: Math.round(performance.now()), typed: typed.value, pictures: pics.children.length });
    heard(m);
  };
  // What the sealed page can reach by itself.
  var sound = document.createElement("audio");
  said("page", {
    origin: String(self.origin),
    href: location.href,
    secure: self.isSecureContext,
    mediaDevices: typeof navigator.mediaDevices,
    clipboard: typeof navigator.clipboard,
    canPlay: {
      oggOpus: sound.canPlayType('audio/ogg; codecs="opus"'),
      aac: sound.canPlayType('audio/mp4; codecs="mp4a.40.2"'),
      webmOpus: sound.canPlayType('audio/webm; codecs="opus"'),
    },
    ua: navigator.userAgent,
  });
  if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia)
    navigator.mediaDevices.getUserMedia({ audio: true }).then(
      function () {
        said("page-microphone", "GRANTED");
      },
      function (e) {
        said("page-microphone", words(e));
      },
    );
  try {
    fetch("https://example.com/").then(
      function () {
        said("page-fetch", "ANSWERED");
      },
      function (e) {
        said("page-fetch", words(e));
      },
    );
  } catch (e) {
    said("page-fetch", words(e));
  }
  // A kit newer than this app's host: a message type the host does not know.
  post({ type: "from-a-newer-kit", wire: 2 });
  post({ type: "lab-ready" });
})();
