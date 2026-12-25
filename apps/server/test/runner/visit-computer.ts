/** A connected computer's runner with its Visits in a real Chrome, whose names all lead to `sites`. */
import { afterEach } from "bun:test";
import path from "node:path";
import { APP_VISIT_CERTIFICATE_BYTES } from "@agenteschat/adapters/app-guards";
import type { AgentScope, MachineRequest, RunnerAccess } from "@agenteschat/adapters/machine-protocol";
import { sealSecret, visitCertificateAad, visitSecretAad } from "@agenteschat/adapters/secret-box";
import type { VisitCertificate, VisitCertificateFile, VisitCommand } from "@agenteschat/adapters/visits";
import { type MadeCertificate, packCertificate } from "../../../../packages/engine/test/certificate-files";
import { BrowserManager, type OwnChrome } from "../../runner/browser";
import { handleRequest } from "../../runner/handlers";
import { agentWorkspace } from "../../runner/paths";
import { Visits, type VisitsOptions } from "../../runner/visits";
import { removeDirs, tempDir } from "./helpers";
import { CHROME, type serveSites } from "./visit-sites";

const FAKE_BROWSER = path.join(import.meta.dir, "fake-agent-browser.mjs");
export const APP = "0199c0de-0000-7000-8000-000000000001";
export const visitId = () => crypto.randomUUID();

/** A certificate that a Visit is to open with, and the addresses of its account. */
export interface Shown {
  made: MadeCertificate;
  /** Its common name. */
  name: string;
  hosts: string[];
  chain?: string[];
}
/** As the server does: packed with a password of its own, sealed to a key that the computer made for this Visit. */
export async function sealShown(
  ask: (request: unknown) => Promise<unknown>,
  { visit, app }: { visit: string; app: string },
  { made, name, hosts, chain }: Shown,
): Promise<VisitCertificate> {
  const { vaultKey } = (await ask({ op: "visit.key", visit, app })) as {
    vaultKey: { keyId: string; publicKey: string };
  };
  const { keyId, publicKey } = vaultKey;
  const password = crypto.randomUUID();
  const file = Buffer.from(packCertificate(made, { password, chain })).toString("base64");
  const its = JSON.stringify({ file, password, name } satisfies VisitCertificateFile);
  const aad = visitCertificateAad({ keyId, visit, hosts });
  return { hosts, keyId, box: await sealSecret(publicKey, its, aad, APP_VISIT_CERTIFICATE_BYTES) };
}

export function visitComputers(sites: ReturnType<typeof serveSites> | null) {
  const dirs: string[] = [];
  const running: { visits: Visits; manager: BrowserManager }[] = [];
  afterEach(async () => {
    for (const { visits, manager } of running.splice(0)) await Promise.all([visits.shutDown(), manager.close()]);
    removeDirs(dirs);
  });
  interface Setup extends Partial<VisitsOptions> {
    atOnce?: number;
    withoutProxy?: boolean;
    home?: string;
  }
  function computer({ atOnce = 4, withoutProxy, home = tempDir("runner-home-"), ...over }: Setup = {}) {
    const ws = tempDir();
    dirs.push(ws, home);
    process.env.FAKE_AB_LOG = path.join(home, "ab.log");
    process.env.FAKE_AB_STATE = path.join(home, "ab-state.json");
    const chromes: OwnChrome[] = [];
    const start = sites?.startChrome({ withoutProxy });
    /** `fail`: no Chrome comes up from now on. */
    const browser = { fail: false };
    const manager = new BrowserManager({
      home,
      log: () => {},
      send: () => true,
      secret: async () => null,
      command: [process.execPath, FAKE_BROWSER],
      chrome: () => CHROME,
      maxSessions: atOnce,
      async startChrome(exe, args, profile, env) {
        if (browser.fail) throw new Error("no Chrome");
        if (/[\\/]visit(s|-profiles)[\\/]/.test(profile.slice(home.length)) && start) {
          const chrome = await start(exe, args, profile, env);
          chromes.push(chrome);
          return chrome;
        }
        // An agent's, which these tests only count.
        const { promise, resolve } = Promise.withResolvers<void>();
        return { pid: 4_000_000 + chromes.length, port: 9, exited: promise, kill: resolve };
      },
    });
    void manager.closeAll();
    const visits = new Visits({
      ...{ home, log: () => {}, browsers: manager },
      lookup: async (host) => (host.startsWith("inside.") ? ["10.0.0.7"] : ["203.0.113.7"]),
      // What answers here is this computer, which stands for the outside.
      isPublic: (address) => address !== "10.0.0.7",
      ...over,
    });
    manager.visits = visits;
    running.push({ visits, manager });
    const access: RunnerAccess = {
      tools: { claude: false, codex: false, commands: false, browser: true, apps: true },
      folders: [],
    } as unknown as RunnerAccess;
    let isPaused = false;
    const context = {
      ...{ workspaceReal: ws, exec: true, token: "agm_x", secretsDir: path.join(home, "secrets") },
      ...{ browser: manager, visits, access: () => access, paused: () => isPaused },
    };
    const ask = (request: unknown) =>
      handleRequest(context, request as MachineRequest, { signal: new AbortController().signal, output: () => {} });
    const open = async (on = ["shop.example.com"], app = APP, key?: string, shown?: Shown) => {
      const visit = visitId();
      const certificate = shown && (await sealShown(ask, { visit, app }, shown));
      const asked = {
        ...{ op: "visit.open", visit, app, sites: on },
        ...(key === undefined ? {} : { key }),
        ...(certificate ? { certificate } : {}),
      };
      const opened = (await ask(asked)) as { opened?: true; busy?: true; why?: string };
      const run = (command: VisitCommand) => ask({ op: "visit.do", visit, command });
      return { visit, ...opened, run, close: () => ask({ op: "visit.close", visit }) };
    };
    /** As the server does: sealed to a key that the Visit's computer made for it, for these hosts of the account. */
    const typeSecret = async (visit: string, target: string, value: string, hosts = ["shop.example.com"]) => {
      const { vaultKey } = (await ask({ op: "visit.key", visit })) as {
        vaultKey: { keyId: string; publicKey: string };
      };
      const { keyId, publicKey } = vaultKey;
      const box = await sealSecret(publicKey, value, visitSecretAad({ keyId, visit, hosts }));
      const command = { verb: "fillSecret", target, hosts, keyId, box };
      return { answer: await ask({ op: "visit.do", visit, command }), command };
    };
    const agent = async (n: number) => {
      const dev: AgentScope = { id: `01a142cb-489d-7000-87a3-efb5adb382c${n}`, handle: `dev${n}` };
      return manager.act(dev, await agentWorkspace(ws, dev), {
        ...{ op: "browser.act", command: "open", args: ["https://shop.example.com/"], timeoutSeconds: 10 },
      });
    };
    return {
      home,
      ws,
      manager,
      visits,
      chromes,
      browser,
      access,
      ask,
      open,
      typeSecret,
      agent,
      pause: () => (isPaused = true),
    };
  }
  return computer;
}
