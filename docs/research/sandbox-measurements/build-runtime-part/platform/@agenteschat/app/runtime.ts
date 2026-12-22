// The runtime part: one module beside an app's bundle, which the bundle imports first. The fixes, the wrapped global
// `fetch` and the opener, one copy of each. An app's source never imports it; `@agenteschat/app` and the platform's
// own aliases do, by this name, which the build points at the module beside the bundle.
import "./fetch";
import "@agenteschat/app/fixes/buffer-write";
import "@agenteschat/app/fixes/generate-key-pair";
import "@agenteschat/app/fixes/websocket-headers";
import "@agenteschat/app/fixes/raw-headers";
import "@agenteschat/app/fixes/set-cookie";
export { AppError, PlatformError } from "./errors";
export { openSocket } from "./open-socket";
// how many times this module was evaluated in the process, for the measurement
const g = globalThis as Record<symbol, unknown>, KEY = Symbol.for("agenteschat.runtime.copies");
g[KEY] = ((g[KEY] as number | undefined) ?? 0) + 1;
