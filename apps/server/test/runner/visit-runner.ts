/** A computer's runner with a real Chrome, and an app of the engine's tests whose server calls it. */
import { expect } from "bun:test";
import { readdirSync } from "node:fs";
import path from "node:path";
import type { RunnerAccess } from "@agenteschat/adapters/machine-protocol";
import { type MachineCaller, MachineRequestError, openFilePull, takeVisitPart } from "@agenteschat/engine";
import type { visitsApp } from "../../../../packages/engine/test/visits-app";
import { BrowserManager } from "../../runner/browser";
import type { RunnerError } from "../../runner/errors";
import { handleRequest } from "../../runner/handlers";
import { CertificateStores } from "../../runner/visit-certificates";
import { Visits } from "../../runner/visits";
import { readBytes } from "../../src/http/read-bytes";
import { removeDirs, tempDir } from "./helpers";
import { CHROME, type serveSites } from "./visit-sites";

export type App = Awaited<ReturnType<typeof visitsApp>>;
/** The server's two addresses for a Visit's files, as its routes answer them (`routes/machines.ts`). */
async function served(app: App, request: Request): Promise<Response> {
  const [deps, machineId] = [{ db: app.f.db, blobs: app.deps.blobs }, app.machine.id];
  const [, what, id = "", number] =
    new URL(request.url).pathname.match(/^\/api\/machines\/(visit-files|pulls)\/([^/]+)(?:\/parts\/(\d+))?$/) ?? [];
  expect(request.headers.get("authorization")).toBe("Bearer agm_x");
  if (what === "pulls") return new Response((await openFilePull(deps, id, machineId)).body as ReadableStream);
  await takeVisitPart(deps, { machineId, id, number: Number(number) }, (bytes) => readBytes(request, bytes));
  return new Response(null, { status: 204 });
}

/**
 * A computer's runner, called as the server's hub does it. `appOf`: the app whose server it is paired with. `shows`: it is the
 * worker of the app's own user in system mode, which alone keeps a certificate. `over`: what ends it goes there.
 */
export function runnerOf(
  sites: ReturnType<typeof serveSites> | null,
  over: (() => Promise<unknown>)[],
  appOf?: () => App,
  { shows = false } = {},
): Pick<MachineCaller, "call"> & { filesLeft(): string[]; storesLeft(): string[] } {
  const [home, ws] = [tempDir("runner-home-"), tempDir()];
  const browsers = new BrowserManager({
    ...{ home, log: () => {}, send: () => true, secret: async () => null, chrome: () => CHROME, maxSessions: 4 },
    startChrome: sites?.startChrome(),
  });
  const fetch = async (url: string, init: RequestInit) => served(appOf?.() as App, new Request(url, init));
  const certificates = shows ? new CertificateStores({ home, log: () => {} }) : undefined;
  const visits = new Visits({
    ...{ home, log: () => {}, browsers, lookup: async () => [], isPublic: () => true, certificates },
    server: { url: "https://chat.example.com", token: "agm_x", fetch },
  });
  browsers.visits = visits;
  over.push(async () => {
    await Promise.all([visits.shutDown(), browsers.close()]);
    removeDirs([home, ws]);
  });
  const tools = { claude: false, codex: false, commands: false, apps: true };
  const context = {
    ...{ workspaceReal: ws, exec: true, token: "agm_x", secretsDir: path.join(home, "secrets") },
    ...{ browser: browsers, visits, access: () => ({ tools, folders: [] }) as RunnerAccess, paused: () => false },
  };
  return {
    filesLeft: () => readdirSync(path.join(home, "visits")),
    storesLeft: () => certificates?.all() ?? [],
    call: async (_machine, request) =>
      handleRequest(context, request, { signal: new AbortController().signal, output: () => {} }).catch((error) => {
        throw new MachineRequestError((error as RunnerError).code, String(error));
      }) as never,
  };
}
