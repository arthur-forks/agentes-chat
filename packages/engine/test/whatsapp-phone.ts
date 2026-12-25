/**
 * A stand-in for WhatsApp itself, for the paired phone of `docs/examples/whatsapp-inbox`: the service that the client
 * library `zapo-js` speaks to, a phone that has the number, and people who write to it.
 *
 * What is real: the library in the app's own bundle, with its handshake, its codes, its keys and each message sealed and
 * opened; and the phone, which is the same library as a phone. What stands in is the service, the library's own
 * `@zapo-js/fake-server`. Two things are put in its place here: it kept no message for a device that was away, as
 * WhatsApp does (`held`), and it told no device that its phone removed it (`removeApp`). The app takes the service for
 * WhatsApp by one key, which `standsIn` writes into the app's source: no other line of it is changed for a test.
 */
import { request as httpsRequest } from "node:https";
import { connect } from "node:net";
import { createServer, type TLSSocket } from "node:tls";
import {
  type BinaryNode,
  buildFailure,
  buildReceipt,
  buildStreamErrorCode,
  buildStreamErrorDeviceRemoved,
  type FakePeer,
  FakeWaServer,
  type FakeWaServerOptions,
  seedFakeMobilePrimary,
  type WaFakeConnectionPipeline,
} from "@zapo-js/fake-server";
import { Glob } from "bun";
import { createStore, WaClient, type WaClientOptions } from "zapo-js";
import { X25519 } from "zapo-js/crypto";
import type { Proto } from "zapo-js/proto";
import { npmRegistry } from "../../adapters/test/npm-registry";
import type { Outside } from "./executions-app";
import { selfSigned } from "./socket-service";

export const NUMBER = "15550100000";
/** WhatsApp's other name for that phone. */
const LID = "900000000000001";
const CHAT = "web.whatsapp.com";
/** The first is one that WhatsApp may name and no approved host covers. */
const HOSTS = ["media-near-1.fna.whatsapp.net", "media-far-1.cdn.whatsapp.net", "mmg.whatsapp.net"];

/** The library as the npm registry has it, from what is installed here. */
export async function registryWithLibrary() {
  const at = `${new URL("../node_modules/zapo-js/", import.meta.url).pathname}`;
  const { name, version, exports, main, module, types } = await Bun.file(`${at}package.json`).json();
  const files: Record<string, string> = {};
  for (const path of new Glob("{dist,spec}/**/*.{js,d.ts,json}").scanSync(at)) {
    // What `require` would take, which no build here does.
    const isOther = /^dist\/(?!esm\/|proto\.js).*(?<!\.d)\.js$/.test(path) && path.endsWith(".js");
    if (!isOther) files[path] = await Bun.file(at + path).text();
  }
  return npmRegistry([{ name, version, files, more: { exports, main, module, types } }]);
}

const pair = await X25519.generateKeyPair();
const root = { publicKey: pair.pubKey, privateKey: pair.privKey, serial: 1 };
/** `lib/phone/client.ts` with the key by which it knows WhatsApp's service. */
export function standsIn(client: string) {
  const at = "const options: WaClientOptions = {";
  if (!client.includes(at)) throw new Error("the app's client is written in another way");
  const key = `{ publicKey: new Uint8Array([${root.publicKey}]), serial: ${root.serial} }`;
  return client.replace(at, `${at}\n    testHooks: { noiseRootCa: ${key} },`);
}

const quiet = { level: "error", child: () => quiet } as unknown as NonNullable<
  ConstructorParameters<typeof WaClient>[1]
>;
for (const say of ["trace", "debug", "info", "warn", "error"] as const) Object.assign(quiet, { [say]: () => {} });

export type Phones = Awaited<ReturnType<typeof standInForWhatsApp>>;
/** `others`: whoever else the app calls. */
export async function standInForWhatsApp(others: Outside) {
  const options: FakeWaServerOptions = {
    ...{ tcp: true, path: "/ws/chat", noiseRootCa: root },
    // The phone apart from the app: what each uploads and is sent is its own.
    sessionKey: ({ clientPayload: { kind, flavor } }: { clientPayload: { kind: string; flavor?: string } }) =>
      kind === "login" && flavor === "mobile" ? "phone" : "app",
  } as never;
  const server = await FakeWaServer.start(options);
  const session = server.session("app");
  server.registerIqHandler({ xmlns: "w:m", type: "set", childTag: "media_conn" }, ({ attrs: { id = "" } }) => ({
    tag: "iq",
    attrs: { id, type: "result", from: "s.whatsapp.net" },
    content: [
      {
        tag: "media_conn",
        attrs: { auth: "a-made-up-word", ttl: "3600", auth_ttl: "3600", max_buckets: "12", id: "1" },
        content: HOSTS.map((hostname) => ({ tag: "host", attrs: { hostname } })),
      },
    ],
  }));

  const store = createStore({});
  const { deviceInfo } = await seedFakeMobilePrimary(store, "phone", { phoneNumber: NUMBER, lidUser: LID });
  const phone = new WaClient(
    {
      ...{ store, sessionId: "phone", testHooks: { noiseRootCa: root } },
      mobileTransport: { deviceInfo, tcpUrl: server.tcpUrl },
    } as unknown as WaClientOptions,
    quiet,
  );
  await phone.connect();

  /** What the app's device was sent and hasn't said it has, in order. */
  const held = new Map<string, BinaryNode>();
  /** The ids of what it said it has. */
  const heard: string[] = [];
  const sent: BinaryNode[] = [];
  let device: WaFakeConnectionPipeline | null = null;
  let isRemoved = false;
  let logins = 0;
  let onHeard: (id: string) => void = () => {};
  let swallows = 0;
  session.onCapturedStanza((node) => {
    const { id = "", type = "", class: of } = node.attrs;
    if (node.tag === "message") {
      sent.push(node);
      // It has it, and the connection ends before it could say so.
      if (swallows > 0 && swallows--) for (const socket of open) socket.destroy();
    }
    // Once it has taken its new identity, WhatsApp hangs up on it, to be dialled as the device it is by then.
    if (node.tag === "iq" && id.startsWith("pair-success-")) void device?.sendStanza(buildStreamErrorCode(515));
    if (node.tag === "receipt" && type === "retry") throw new Error(`the app couldn't open ${id}`);
    if (node.tag !== "receipt" && !(node.tag === "ack" && of === "message")) return;
    if (!held.delete(id)) return;
    heard.push(id);
    onHeard(id);
  });
  const open = new Set<TLSSocket>();
  const people = new Map<string, FakePeer>();
  let logouts = 0;
  // What a device asks for itself: the phone's own list has to lose it too.
  session.registries.onLogout(() => {
    logouts++;
    server.session("phone").revokeCompanionDevices(null);
  });
  const push = async (node: BinaryNode) => {
    held.set(node.attrs.id ?? "", node);
    // It is away, and gets it as it comes back.
    await device?.sendStanza(node).catch(() => {});
  };
  server.onAuthenticatedPipeline(async (pipeline) => {
    const its = pipeline.clientPayload as { kind: string; flavor?: string } | null;
    if (its?.flavor === "mobile") return;
    device = pipeline;
    if (its?.kind === "registration") {
      // Another device than the one before it, though the service takes both for one: it has keys of its own.
      Object.assign((session as unknown as { preKeyDispenser: object }).preKeyDispenser, {
        ...{ lastIdentityKey: null, capturedPreKeyBundle: null },
      });
      people.clear();
      isRemoved = false;
      return void (await server.offerCompanionPairing(pipeline));
    }
    logins++;
    if (isRemoved) return pipeline.sendStanza(buildFailure({ reason: "401" }));
    for (const node of [...held.values()]) await pipeline.sendStanza(node).catch(() => {});
  });

  const made = selfSigned(CHAT);
  let isAway = false;
  const front = createServer({ cert: made.cert, key: made.key }, (socket) => {
    socket.on("error", () => {});
    if (isAway) return void socket.destroy();
    open.add(socket);
    const inside = connect(server.port, server.host);
    inside.on("error", () => {});
    socket.pipe(inside).pipe(socket);
    socket.on("close", () => {
      open.delete(socket);
      inside.destroy();
    });
    inside.on("close", () => socket.destroy());
  });
  await new Promise<void>((done) => front.listen(0, "127.0.0.1", done));
  const { port } = front.address() as { port: number };
  const media = new URL(server.mediaUrl("/"));
  /** Files that the service was asked for or given, as `POST host/path`. */
  const files: string[] = [];
  const nextFile: number[] = [];

  /** Whoever writes to the app's device: they need its keys, which it gives once it is paired. */
  async function peer(jid: string, displayName?: string): Promise<FakePeer> {
    const known = people.get(jid);
    if (known) return known;
    const one = await server.createFakePeer({ jid, displayName }, device as WaFakeConnectionPipeline);
    Object.assign((one as unknown as { deps: object }).deps, { pushStanza: push });
    people.set(jid, one);
    return one;
  }
  return {
    ...{ server, held, heard, sent, files, nextFile, peer },
    outside: {
      ...others,
      request: ((options: { hostname: string; method: string; path: string }, onAnswer: (res: unknown) => void) => {
        const { hostname, method, path } = options;
        if (!hostname.endsWith(".whatsapp.net"))
          return (others.request as (...of: unknown[]) => unknown)(options, onAnswer);
        files.push(`${method} ${hostname}${path.split("?")[0]}`);
        const status = nextFile.shift();
        const at = { hostname: media.hostname, port: media.port, rejectUnauthorized: false, agent: false };
        return httpsRequest({ ...options, ...at, ...(status && { path: "/not-there" }) }, onAnswer as never);
      }) as unknown as Outside["request"],
      resolve: async () => [{ address: "93.184.216.34", family: 4 as const }],
      reach: () => ({ host: "127.0.0.1", port }),
      ca: made.cert,
    } satisfies Outside,
    get logins() {
      return logins;
    },
    /** Told of each message as the app's device says it has it. */
    whenHeard(told: (id: string) => void) {
      onHeard = told;
    },
    /** Somebody types the code on the phone, and lets go of one it still waits with. */
    async type(code: string) {
      type Waits = { pendingFinish: { resolve(finish: object): void } | null };
      (phone.mobile as unknown as Waits).pendingFinish?.resolve({ wrappedKeyBundle: new Uint8Array(1) });
      await phone.mobile.linkCompanionByCode(code);
    },
    /** The devices that the phone lists as linked. */
    linked: () => server.session("phone").companionHost.linkedCompanions(),
    /** How often the app signed out by itself. */
    loggedOut: () => logouts,
    /** The phone's own word to its devices, such as a part of its history. */
    own: () => peer(`${NUMBER}@s.whatsapp.net`),
    send: async (from: string, message: Proto.IMessage, more: { id?: string; t?: number; name?: string } = {}) =>
      (await peer(from.includes("@") ? from : `${from}@s.whatsapp.net`, more.name)).sendMessage(message as never, more),
    /** The person's phone says how far an answer came. */
    receipt: (from: string, id: string, type: "delivery" | "read" | "played") =>
      push(buildReceipt({ id, from: `${from}@s.whatsapp.net`, type, t: Math.floor(Date.now() / 1000) })),
    /** A file as somebody's phone leaves it with the service: what a message says of it. */
    async leaves(mediaType: "image" | "ptt" | "document" | "history", plaintext: Uint8Array) {
      const { path: directPath, ...its } = await server.publishMediaBlob({ mediaType, plaintext });
      return { directPath, ...its };
    },
    /** The message somebody was sent last, opened with their own key. */
    async lastTo(number: string) {
      const stanza = sent.filter(({ attrs }) => attrs.to?.startsWith(number)).at(-1);
      const opened = stanza && (await (await peer(`${number}@s.whatsapp.net`)).decryptStanza(stanza));
      if (!opened) throw new Error(`nothing was sent to ${number}`);
      return { id: stanza.attrs.id as string, message: opened.message as Proto.IMessage };
    },
    /** Every connection is cut, and none comes to be until it is `back`. */
    away(is = true) {
      isAway = is;
      if (is) for (const socket of open) socket.destroy();
    },
    /** The next message reaches WhatsApp, and its word for it never comes back. */
    swallows() {
      swallows++;
    },
    cut() {
      for (const socket of open) socket.destroy();
    },
    /** Somebody removes the app on the phone. */
    async removeApp() {
      isRemoved = true;
      // One that is away is told as it signs in again.
      await device?.sendStanza(buildStreamErrorDeviceRemoved()).catch(() => {});
    },
    async close() {
      await phone.disconnect().catch(() => {});
      front.close();
      for (const socket of open) socket.destroy();
      await server.stop();
    },
  };
}
