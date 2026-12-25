/** Test fake — apps moved as App packages (ADR 0403 §11), same shapes as the server's `…/workspace-app-packages` routes. */
import {
  type ApiClient,
  ApiError,
  type WorkspaceAppPackageKept,
  type WorkspaceAppPackageLook,
  type WorkspaceAppPackageRefused,
} from "@agenteschat/client";

export interface FakeAppPackage {
  /** What building the file shows; unset: `fakePackageLook()`. */
  look?: WorkspaceAppPackageLook | WorkspaceAppPackageRefused | ApiError;
  /** What keeping it comes to; unset: the app arrives. */
  kept?: Partial<WorkspaceAppPackageKept> | WorkspaceAppPackageRefused | ApiError;
  /** Each build takes as long as this. */
  wait?: Promise<void>;
  /** The one that keeps it takes as long as this besides. */
  waitToKeep?: Promise<void>;
}

export const packageFile = (name = "clinic-inbox-v7.zip", size = 2048) =>
  new File([new Uint8Array(size)], name, { type: "application/zip" });

export const fakePackageLook = (over: Partial<WorkspaceAppPackageLook> = {}): WorkspaceAppPackageLook => ({
  ok: true,
  says: { name: "Clinic inbox", version: 7 },
  app: { name: "Clinic inbox", description: "Answers the clinic's messages.", language: "en" },
  declares: [
    { what: "page", change: "added" },
    { what: "tool", change: "added", name: "inbox.list", title: "List the messages", does: "read", agents: true },
    { what: "host", change: "added", name: "api.example.com", postReads: false },
    { what: "host", change: "added", name: null, postReads: false },
    { what: "account", change: "added", name: "whatsapp", hosts: ["api.example.com"] },
    { what: "schedule", change: "added", name: "remind", timing: { cron: "0 9 * * *", timezone: "America/Sao_Paulo" } },
  ],
  unserved: [],
  migrations: 2,
  packages: [{ name: "zod", version: "4.1.5" }],
  packagesMore: 2,
  files: [
    { path: "index.ts", size: 2048, text: "export default 1;\n", cut: false },
    { path: "lib/reply.ts", size: 512, text: "export const reply = 1;\n", cut: false },
    { path: "logo.png", size: 4096, text: null, cut: false },
  ],
  copy: { handle: "clinic-inbox", refusal: null },
  yours: [],
  ...over,
});

export function createFakeAppPackages(
  log: (method: string, ...args: unknown[]) => void,
  state: () => FakeAppPackage,
): Pick<ApiClient["workspaceApps"], "lookAtPackage" | "importPackage" | "exportPackage"> {
  /** As a build that is stopped: whoever asked hears an `AbortError`. */
  const built = async (signal?: AbortSignal, more?: Promise<void>) => {
    const stopped = new Promise<never>((_, reject) => {
      signal?.addEventListener("abort", () => {
        log("workspaceApps.packageStopped");
        reject(new DOMException("Stopped", "AbortError"));
      });
    });
    await Promise.race([Promise.all([state().wait, more]), stopped]);
  };
  return {
    lookAtPackage: async (orgId, file, signal) => {
      log("workspaceApps.lookAtPackage", orgId, file.name);
      await built(signal);
      const answer = state().look ?? fakePackageLook();
      if (answer instanceof ApiError) throw answer;
      return structuredClone(answer);
    },
    importPackage: async (orgId, file, to, signal) => {
      log("workspaceApps.importPackage", orgId, file.name, to);
      await built(signal, state().waitToKeep);
      const { kept, look } = state();
      if (kept instanceof ApiError) throw kept;
      if (kept && "problems" in kept) return structuredClone(kept);
      const mine = look && "yours" in look ? look.yours.find(({ id }) => id === to.into) : undefined;
      return {
        ok: true,
        app: mine ?? { id: "app-clinic", handle: to.handle ?? "clinic-inbox", name: "Clinic inbox" },
        version: mine ? mine.version + 1 : 1,
        live: mine === undefined,
        ...kept,
      };
    },
    exportPackage: async (orgId, app, version) => {
      log("workspaceApps.exportPackage", orgId, app, version);
      return { url: `/package/${app}/${version}`, name: `orders-v${version}.zip` };
    },
  };
}
