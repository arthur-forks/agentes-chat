import bufferWrite from "@agenteschat/app/fixes/buffer-write.js" with { type: "text" };
import generateKeyPair from "@agenteschat/app/fixes/generate-key-pair.js" with { type: "text" };
import rawHeaders from "@agenteschat/app/fixes/raw-headers.js" with { type: "text" };
import setCookie from "@agenteschat/app/fixes/set-cookie.js" with { type: "text" };
import runtime from "@agenteschat/app/runtime.js" with { type: "text" };
import sockets from "@agenteschat/app/sockets.js" with { type: "text" };
import { PLATFORM_URL } from "@agenteschat/app/sql";
import { APP_LOG_BYTES, APP_LOG_LINE_BYTES, APP_SOCKET_MESSAGE_BYTES } from "../app-guards";
import type { AppProgram } from "./protocol";

/**
 * The runtime's date for new builds: a constant of the release, never later than the date of the workerd it ships
 * (ADR 0402 §13).
 */
export const APP_COMPATIBILITY_DATE = "2026-12-01";

/** Node's built-in modules, as far as the runtime has them. Named with every Version, as its date is. */
export const APP_COMPATIBILITY_FLAGS = ["nodejs_compat"];

/**
 * What the platform answers for the runtime where it differs from Node (ADR 0402 §12), in the order they load. Of the two
 * that read an answer of `node:http`, the last to load is the first to see it: the cookies are a list by the time the raw
 * headers are written.
 */
const FIXES: Record<string, string> = {
  "buffer-write.js": bufferWrite,
  "generate-key-pair.js": generateKeyPair,
  "raw-headers.js": rawHeaders,
  "set-cookie.js": setCookie,
};

/** What the runtime part holds an app to. */
const LIMITS = {
  logBytes: APP_LOG_BYTES,
  lineBytes: APP_LOG_LINE_BYTES,
  messageBytes: APP_SOCKET_MESSAGE_BYTES,
  platform: PLATFORM_URL,
};

/**
 * A program from an app's bundle, an ES module whose default export is `{ call(request: AppRequest, { signal }) }`: the
 * signal fires when a Listener's copy has to stop, its reason an `AppStopReason`. The runtime part and the
 * fixes are modules beside it that load first: inside a large bundle their probes would slow its load.
 */
export function appProgram(bundle: string, compatibilityDate = APP_COMPATIBILITY_DATE): AppProgram {
  return {
    compatibilityDate,
    compatibilityFlags: APP_COMPATIBILITY_FLAGS,
    main: "main.js",
    modules: {
      "main.js": `${Object.keys(FIXES)
        .map((name) => `import "./${name}";\n`)
        .join("")}import { serve } from "./runtime.js";
import app from "./app.js";
export default serve(app, ${JSON.stringify(LIMITS)});
`,
      ...FIXES,
      "runtime.js": runtime,
      "sockets.js": sockets,
      "app.js": bundle,
    },
  };
}
