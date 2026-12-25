/** Test fake — an app's connections to outside services (ADR 0408 §10), same shape as `…/workspace-apps/{app}/sockets`. */
import type { ApiClient, WorkspaceAppSocket } from "@agenteschat/client";
import type { FakeAppAccess } from "./workspace-apps";

/** One of them, and whose it is: a Listener's or a Step's, by its id. */
export interface FakeSocket extends WorkspaceAppSocket {
  listener?: string;
  step?: string;
}
const AT = "2026-12-23T12:00:00.000Z";
export const fakeSocket = (id: string, over: Partial<FakeSocket> = {}): FakeSocket => ({
  ...{ id, host: "stream.example.com", openedIn: "listener", openedBy: "whatsapp", openedAt: AT },
  ...{ received: { messages: 312, bytes: 1_300_000 }, sent: { messages: 40, bytes: 8200 }, closed: null },
  ...over,
});
export const fakeClosedSocket = (
  id: string,
  closed: Partial<NonNullable<WorkspaceAppSocket["closed"]>>,
  over: Partial<FakeSocket> = {},
): FakeSocket => fakeSocket(id, { closed: { at: AT, by: "server", code: null, reason: null, ...closed }, ...over });

const PAGE = 20;
export function createFakeSockets(
  log: (method: string, ...args: unknown[]) => void,
  known: (app: string) => FakeAppAccess | undefined,
): Pick<ApiClient["workspaceApps"], "sockets"> {
  return {
    sockets: async (orgId, app, { listener, step, before }) => {
      log("workspaceApps.sockets", orgId, app, { listener, step, before });
      const its = (known(app)?.sockets ?? []).filter(
        (one) => (!listener || one.listener === listener) && (!step || one.step === step),
      );
      const said = ({ listener: _, step: __, ...one }: FakeSocket): WorkspaceAppSocket => one;
      const closed = its.filter((one) => one.closed);
      const from = before ? closed.findIndex(({ id }) => id === before) + 1 : 0;
      const page = closed.slice(from, from + PAGE);
      return structuredClone({
        open: before ? [] : its.filter((one) => !one.closed).map(said),
        closed: page.map(said),
        next: closed.length > from + PAGE ? (page.at(-1)?.id ?? null) : null,
      });
    },
  };
}
