import runtime from "@agenteschat/app/runtime.js" with { type: "text" };
import { APP_LOG_BYTES, APP_LOG_LINE_BYTES } from "../app-guards";
import type { AppProgram } from "./protocol";

/**
 * The runtime's date for new builds: a constant of the release, never later than the date of the workerd it ships
 * (ADR 0402 §13).
 */
export const APP_COMPATIBILITY_DATE = "2026-12-01";

/** Node's built-in modules, as far as the runtime has them. Named with every Version, as its date is. */
export const APP_COMPATIBILITY_FLAGS = ["nodejs_compat"];

/**
 * A program from an app's bundle, an ES module whose default export is `{ call(request: AppRequest, { signal }) }`: the
 * signal fires when a Listener's copy has to stop, its reason an `AppStopReason`. The runtime part is a module beside it
 * that loads first.
 */
export function appProgram(bundle: string, compatibilityDate = APP_COMPATIBILITY_DATE): AppProgram {
  return {
    compatibilityDate,
    compatibilityFlags: APP_COMPATIBILITY_FLAGS,
    main: "main.js",
    modules: {
      "main.js": `import { serve } from "./runtime.js";
import app from "./app.js";
export default serve(app, { logBytes: ${APP_LOG_BYTES}, lineBytes: ${APP_LOG_LINE_BYTES} });
`,
      "runtime.js": runtime,
      "app.js": bundle,
    },
  };
}
