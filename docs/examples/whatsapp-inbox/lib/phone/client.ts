/** The library, over the app's own tables and through a gate: nothing it says leaves before what it learnt is kept. */
import type { Ctx } from "@agenteschat/app";
import { createNoopLogger, isGroupOrBroadcastJid, isNewsletterJid, WaClient, type WaClientOptions } from "zapo-js";
import type { Kept, Statement } from "./kept";
import { openStores } from "./stores";

/** One of the two addresses the library knows: it would dial both and drop one. */
const CHAT = "wss://web.whatsapp.com/ws/chat";
/** How long it waits before it dials again where WhatsApp couldn't be reached. */
const AGAIN_MS = 30_000;

type Warns = NonNullable<ConstructorParameters<typeof WaClient>[1]>;
/** What it warns of, without the numbers and names it gives beside that: people read this log. */
const logger: Warns = {
  ...createNoopLogger("warn"),
  warn: (message) => console.warn(message),
  error: (message) => console.error(message),
  child: () => logger,
};

const Outside = globalThis.WebSocket;
/** The library takes whichever `WebSocket` there is as it dials, and has no other place to give it one. */
function gate(kept: Pick<Kept<never>, "leave">, closed: (code: number) => void) {
  globalThis.WebSocket = class extends Outside {
    constructor(...given: ConstructorParameters<typeof WebSocket>) {
      super(...given);
      this.addEventListener("close", ({ code }) => closed(code));
    }
    override send(data: Parameters<WebSocket["send"]>[0]) {
      kept.leave(() => {
        if (this.readyState === Outside.OPEN) super.send(data);
      });
    }
  };
}

/** Ends its connection, and waits no longer than a copy that has to end can. */
export const hangUp = (client: WaClient) =>
  Promise.race([client.disconnect(), new Promise((done) => setTimeout(done, 5_000))]).catch(() => {});

/** `closed`: told each time a connection ends, or never came to be. */
export async function openClient<Row>(
  ctx: Ctx,
  phone: string,
  written: (rows: Row[]) => Statement[],
  closed: (code: number) => void,
) {
  const { kept, store, credentials } = await openStores(ctx, phone, written);
  gate(kept, closed);
  const options: WaClientOptions = {
    ...{ store, sessionId: "phone", chatSocketUrls: [CHAT], reconnectIntervalMs: AGAIN_MS },
    // The phone goes on ringing for each message, and shows this among its linked devices.
    ...{ markOnlineOnConnect: false, deviceBrowser: "chrome", deviceOsDisplayName: "Team inbox" },
    // What there is of the time before is taken in here, from where a copy was cut off (`history.ts`).
    history: { enabled: false },
  };
  const client = new WaClient(options, logger);
  // Left on the phone: their keys would only take room.
  client.ignoreKey(({ remoteJid }) => !!remoteJid && (isGroupOrBroadcastJid(remoteJid) || isNewsletterJid(remoteJid)));
  return { client, kept, store: store.session("phone"), credentials, close: () => store.destroy() };
}
