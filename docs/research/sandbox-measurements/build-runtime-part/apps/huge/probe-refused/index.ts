// `googleapis` where the server refuses its host: what the app catches and how many calls were made for it.
import { google } from "googleapis";
import { PlatformError } from "@agenteschat/app";
import { answer, t } from "../../../probes/t";
export default { async fetch() {
  await t("googleapis, its host refused", async () => {
    const auth = new google.auth.OAuth2(); auth.setCredentials({ access_token: "made-up-access-token" });
    try { await google.drive({ version: "v3", auth }).files.list({ pageSize: 2 }); return "NO ERROR"; } catch (e: any) { let x = e, deep = 0; while (x && !(x instanceof PlatformError)) { x = x.cause; deep++; } return `throws ${e.constructor?.name} code ${e.code} "${e.message}"; the platform's error is ${x ? (deep ? `${deep} cause(s) down` : "the error itself") + ` (${x.code})` : "nowhere"}`; }
  });
  await t("calls the server saw", async () => String(((await (await fetch("http://stand-in.example/attempts")).json()) as Record<string, number>)["www.googleapis.com"]));
  return answer();
} };
