/** What an app's code failed with, as the platform keeps it. */
import { APP_STEP_ERROR_CHARS, type AppAnswer, type AppFailure } from "@agenteschat/adapters";
import type { schema } from "@agenteschat/db";
import { cutText, pgSafeText } from "../format";
import type { AppVersion } from "./versions";
import { withoutAddresses } from "./webhooks/address";

/**
 * As words of the app's own, all of it is made fit to be kept: what can't be would have the Step run for ever, and a
 * webhook's address in them would let whoever reads them call it.
 */
export function errorOf(
  { code, what, reason, appCode, message }: AppFailure,
  logs: AppAnswer["logs"],
  /** The Version that ran. */
  { id }: Pick<AppVersion, "id">,
): schema.WorkspaceAppStepError {
  const said = (text: string | undefined) =>
    text ? pgSafeText(cutText(withoutAddresses(text), APP_STEP_ERROR_CHARS)) : undefined;
  // What else it threw goes to its log alone: the last line there says it.
  const thrown = code === "failed" ? logs.filter(({ level }) => level === "error").at(-1)?.text : undefined;
  return {
    code,
    what: said(what),
    reason: said(reason),
    appCode: said(appCode),
    message: said(message ?? thrown),
    ...(thrown && !message ? { builtAs: id } : {}),
  };
}
