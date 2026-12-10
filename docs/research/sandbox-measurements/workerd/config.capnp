using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [ (name = "main", worker = .host), (name = "egress", worker = .egress) ],
  sockets = [ (name = "http", address = "127.0.0.1:8787", http = (), service = "main") ],
);
const host :Workerd.Worker = (
  modules = [
    (name = "host.js", esModule = embed "host.js"),
    (name = "app-src", text = embed "app.js"),
    (name = "bundle-src", text = embed "bundle.js"),
  ],
  compatibilityDate = "2026-11-01",
  bindings = [ (name = "LOADER", workerLoader = ()), (name = "EGRESS", service = "egress") ],
);
const egress :Workerd.Worker = (
  modules = [ (name = "egress.js", esModule = embed "egress.js") ],
  compatibilityDate = "2026-11-01",
);
