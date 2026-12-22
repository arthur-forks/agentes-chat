// A refused `fetch` under real libraries: what the library throws, whether the platform's code can still be found, and
// how many calls the server saw, since a library may try again. Beside it, a service that did not answer.
import axios from "axios";
import ky from "ky";
import { ofetch } from "ofetch";
import OpenAI from "openai";
import pRetry from "p-retry";
import isNetworkError from "is-network-error";
import nodeFetch from "node-fetch";
import { PlatformError } from "@agenteschat/app";
import { answer, S, t } from "../../../probes/t";
type Any = any;
const where = (e: Any): string => { for (let x = e, path = "the error itself"; x && typeof x === "object"; x = x.cause, path = path === "the error itself" ? "its cause" : path + "'s cause") if (x instanceof PlatformError) return `${path} (${x.code})`; return "nowhere"; };
const attempts = async (tag: string) => ((await (await fetch(`${S}/attempts`)).json()) as Record<string, number>)[tag] ?? 0;
export default { async fetch() {
  for (const [what, path] of [["refused", "/refused"], ["not answered", "/failed"]] as const) {
    const go = (name: string, f: (url: string) => Promise<unknown>) => t(`${what}: ${name}`, async () => {
      const tag = name.replace(/\W+/g, "-"); await attempts(tag); let out: string;
      try { await f(`${S}${path}?tag=${tag}`); out = "NO ERROR"; } catch (e: Any) { out = `throws ${e?.constructor?.name === "Object" ? "an object" : (e?.name ?? "?")}${e?.code ? " " + e.code : ""} "${String(e?.message).slice(0, 80)}"; the platform's error is ${where(e)}`; }
      return `${out}; calls the server saw ${await attempts(tag)}`;
    });
    await go("fetch", (u) => fetch(u));
    await go("the alias of node-fetch", (u) => nodeFetch(u));
    await go("axios", (u) => axios.get(u));
    await go("axios, its fetch adapter", (u) => axios.get(u, { adapter: "fetch" }));
    await go("ky", (u) => ky.get(u, { retry: { limit: 2, backoffLimit: 20 } }).json());
    await go("ofetch", (u) => ofetch(u, { retry: 2, retryDelay: 10 }));
    await go("openai", (u) => new OpenAI({ apiKey: "made-up", baseURL: u.split("?")[0], defaultQuery: { tag: "openai" }, maxRetries: 2 }).models.list());
    await go("p-retry", (u) => pRetry(() => fetch(u), { retries: 2, minTimeout: 10 }));
    await t(`${what}: is-network-error`, async () => { try { await fetch(`${S}${path}`); } catch (e) { return String(isNetworkError(e)); } return "no error"; });
  }
  return answer();
} };
