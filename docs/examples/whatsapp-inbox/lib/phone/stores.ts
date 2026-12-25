/** Where the library keeps what it knows: its keys among the app's rows, and in memory what it can ask for again. */
import type { Ctx } from "@agenteschat/app";
import { createStore, type WaAuthCredentials, type WaStore } from "zapo-js";
import { signalAddressKey } from "zapo-js/protocol";
import { decodeSignalSessionRecord, encodeSignalSessionRecord } from "zapo-js/signal";
import {
  WaAppStateMemoryStore,
  WaIdentityMemoryStore,
  type WaPreKeyMemoryStore,
  WaPrivacyTokenMemoryStore,
  WaRetryMemoryStore,
  WaSessionMemoryStore,
  WaSignalMemoryStore,
} from "zapo-js/store";
import { bytesToHex } from "zapo-js/util";
import { Kept, pack, type Statement, unpack } from "./kept";

type Session = ReturnType<WaStore["session"]>;
type Of<Store extends keyof Session, Method extends keyof Session[Store]> = Session[Store][Method] extends (
  ...given: infer Given
) => unknown
  ? Given
  : never;

/** How long somebody's phone may still ask for a message again that it couldn't open. */
const AGAIN_MS = 7 * 86_400_000;

/** Read as a copy starts, all of each. Of sessions, identities and tokens there is one for each person, read as they write. */
const NONE = new Map<string, string>();
const WHOLE = ["auth", "signal", "prekey", "sync-key"];

export async function openStores<Row>(ctx: Ctx, phone: string, written: (rows: Row[]) => Statement[]) {
  await ctx.sql.exec(
    "delete from phone_keys where phone = $1 and kind = 'sent' and (value::jsonb ->> 'expiresAtMs')::float8 < $2",
    ...[phone, Date.now()],
  );
  const { kept, all } = await Kept.open(ctx, phone, WHOLE, written);
  const [auth = NONE, signal = NONE, preKeys = NONE, syncKeys = NONE] = all;
  let credentials = auth.has("me") ? unpack<WaAuthCredentials>(auth.get("me") as string) : null;
  const domains = {
    auth: () => ({
      load: async () => credentials,
      save: async (its: WaAuthCredentials) => {
        credentials = its;
        kept.set("auth", "me", pack(its));
      },
      clear: async () => {
        credentials = null;
        kept.set("auth", "me", null);
      },
    }),
    signal: await signalStore(kept, signal),
    preKey: await preKeyStore(kept, preKeys),
    session: () => new Sessions(kept),
    identity: () => new Identities(kept),
    privacyToken: () => new Tokens(kept),
    appState: await syncKeyStore(kept, syncKeys),
  };
  const store = createStore({
    backends: { rows: { stores: domains as never, caches: { retry: () => new SentLately(kept) } as never } },
    providers: {
      ...{ auth: "rows", signal: "rows", preKey: "rows", session: "rows", identity: "rows", privacyToken: "rows" },
      ...{ appState: "rows", senderKey: "memory", messages: "none", threads: "none", contacts: "none" },
    } as never,
    cacheProviders: { retry: "rows" } as never,
    cacheLayer: { session: false, identity: false, privacyToken: false },
  });
  return { kept, store, credentials: () => credentials };
}

/** Its own identity, and the key it signs with and changes from time to time. */
async function signalStore<Row>(kept: Kept<Row>, rows: Map<string, string>) {
  class Signal extends WaSignalMemoryStore {
    override async setRegistrationInfo(...given: Of<"signal", "setRegistrationInfo">) {
      await super.setRegistrationInfo(...given);
      kept.set("signal", "registration", pack(given[0]));
    }
    override async setSignedPreKey(...given: Of<"signal", "setSignedPreKey">) {
      await super.setSignedPreKey(...given);
      kept.set("signal", "signed", pack(given[0]));
    }
    override async setSignedPreKeyRotationTs(...given: Of<"signal", "setSignedPreKeyRotationTs">) {
      await super.setSignedPreKeyRotationTs(...given);
      kept.set("signal", "rotated", pack(given[0]));
    }
    override async clear() {
      await super.clear();
      for (const id of ["registration", "signed", "rotated"]) kept.set("signal", id, null);
    }
  }
  const known = <T>(id: string) => (rows.has(id) ? unpack<T>(rows.get(id) as string) : null);
  const store = new Signal();
  const registration = known<Of<"signal", "setRegistrationInfo">[0]>("registration");
  const signed = known<Of<"signal", "setSignedPreKey">[0]>("signed");
  // The class it is made from takes them in without a word to the rows.
  const quiet = WaSignalMemoryStore.prototype;
  if (registration) await quiet.setRegistrationInfo.call(store, registration);
  if (signed) await quiet.setSignedPreKey.call(store, signed);
  await quiet.setSignedPreKeyRotationTs.call(store, known<number>("rotated"));
  return () => store;
}

/** The keys that strangers write their first message with, each good for one. */
async function preKeyStore<Row>(kept: Kept<Row>, rows: Map<string, string>) {
  type PreKey = Of<"preKey", "putPreKey">[0];
  /** `next`: the id of the next one that is made. `given`: WhatsApp has all up to this one. */
  interface About {
    next: number;
    given: number;
    has: boolean;
  }
  const { next, given, has } = rows.has("about")
    ? unpack<About>(rows.get("about") as string)
    : { next: 1, given: 0, has: false };
  const about = { next, given, has };
  const say = () => kept.set("prekey", "about", pack(about));
  const keys = new Map<number, PreKey>();
  for (const [id, value] of rows) if (id !== "about") keys.set(Number(id), unpack<PreKey>(value));

  // Without the methods for keys that also hold against a quantum computer, the library makes the usual ones alone.
  const store = {
    putPreKey: async (record: PreKey) => {
      keys.set(record.keyId, record);
      kept.set("prekey", String(record.keyId), pack(record));
      if (record.keyId >= about.next) about.next = record.keyId + 1;
      say();
    },
    getOrGenPreKeys: async (count: number, make: (id: number) => PreKey | Promise<PreKey>) => {
      const free = [...keys.values()].filter(({ keyId }) => keyId > about.given).sort((a, b) => a.keyId - b.keyId);
      while (free.length < count) {
        const record = await make(about.next++);
        await store.putPreKey(record);
        free.push(record);
      }
      return free.slice(0, count);
    },
    getOrGenSinglePreKey: async (make: (id: number) => PreKey | Promise<PreKey>) =>
      (await store.getOrGenPreKeys(1, make))[0],
    getPreKeyById: async (id: number) => keys.get(id) ?? null,
    getPreKeysById: async (ids: readonly number[]) => ids.map((id) => keys.get(id) ?? null),
    consumePreKeyById: async (id: number) => {
      const its = keys.get(id) ?? null;
      if (its) {
        keys.delete(id);
        kept.set("prekey", String(id), null);
      }
      return its;
    },
    markKeyAsUploaded: async (id: number) => {
      about.given = Math.max(about.given, id);
      say();
    },
    setServerHasPreKeys: async (value: boolean) => {
      about.has = value;
      say();
    },
    getServerHasPreKeys: async () => about.has,
    clear: async () => {
      for (const id of keys.keys()) kept.set("prekey", String(id), null);
      keys.clear();
      Object.assign(about, { next: 1, given: 0, has: false });
      say();
    },
  } satisfies Partial<Record<keyof WaPreKeyMemoryStore, unknown>>;
  return () => store;
}

const bytes = (text: string | null) => (text === null ? null : new Uint8Array(Buffer.from(text, "base64")));
const text = (its: Uint8Array) => Buffer.from(its).toString("base64");

/** Where it stands with each device of each person: it changes with every message, in and out. */
class Sessions extends WaSessionMemoryStore {
  constructor(readonly kept: Pick<Kept<never>, "set" | "read">) {
    super();
  }
  override async getSessionsBatch(addresses: Of<"session", "getSessionsBatch">[0]) {
    const found = await this.kept.read("session", addresses.map(signalAddressKey));
    return found.map((its) => (its === null ? null : decodeSignalSessionRecord(bytes(its))));
  }
  override async getSession(address: Of<"session", "getSession">[0]) {
    return (await this.getSessionsBatch([address]))[0] ?? null;
  }
  override async hasSessions(addresses: Of<"session", "hasSessions">[0]) {
    return (await this.kept.read("session", addresses.map(signalAddressKey))).map((its) => its !== null);
  }
  override async hasSession(address: Of<"session", "hasSession">[0]) {
    return (await this.hasSessions([address]))[0] ?? false;
  }
  override async setSession(...[address, session]: Of<"session", "setSession">) {
    this.kept.set("session", signalAddressKey(address), text(encodeSignalSessionRecord(session)));
  }
  override async setSessionsBatch(entries: Of<"session", "setSessionsBatch">[0]) {
    for (const { address, session } of entries) await this.setSession(address, session);
  }
  override async deleteSession(address: Of<"session", "deleteSession">[0]) {
    this.kept.set("session", signalAddressKey(address), null);
  }
}

/** Who each of those devices is. */
class Identities extends WaIdentityMemoryStore {
  constructor(readonly kept: Pick<Kept<never>, "set" | "read">) {
    super();
  }
  override async getRemoteIdentities(addresses: Of<"identity", "getRemoteIdentities">[0]) {
    return (await this.kept.read("identity", addresses.map(signalAddressKey))).map(bytes);
  }
  override async getRemoteIdentity(address: Of<"identity", "getRemoteIdentity">[0]) {
    return (await this.getRemoteIdentities([address]))[0] ?? null;
  }
  override async setRemoteIdentity(...[address, key]: Of<"identity", "setRemoteIdentity">) {
    this.kept.set("identity", signalAddressKey(address), text(key));
  }
  override async setRemoteIdentities(entries: Of<"identity", "setRemoteIdentities">[0]) {
    for (const { address, identityKey } of entries) await this.setRemoteIdentity(address, identityKey);
  }
}

type Token = Of<"privacyToken", "upsert">[0];
/** What shows WhatsApp that a person knows this number: without it a message to them may be turned away. */
class Tokens extends WaPrivacyTokenMemoryStore {
  constructor(readonly kept: Pick<Kept<never>, "set" | "read">) {
    super();
  }
  override async upsert(given: Token) {
    const before = await this.getByJid(given.jid);
    const said = Object.entries(given).filter(([, its]) => its !== undefined);
    this.kept.set("token", given.jid, pack({ ...before, ...Object.fromEntries(said) }));
  }
  override async upsertBatch(records: readonly Token[]) {
    await this.kept.read(
      "token",
      records.map(({ jid }) => jid),
    );
    for (const one of records) await this.upsert(one);
  }
  override async getByJid(jid: string) {
    const [found] = await this.kept.read("token", [jid]);
    return found ? unpack<Token>(found) : null;
  }
  override async deleteByJid(jid: string) {
    const [found] = await this.kept.read("token", [jid]);
    if (found) this.kept.set("token", jid, null);
    return found ? 1 : 0;
  }
}

/** Keys to the settings that a person's devices share. The settings themselves are asked for again. */
async function syncKeyStore<Row>(kept: Kept<Row>, rows: Map<string, string>) {
  type SyncKey = Of<"appState", "upsertSyncKeys">[0][number];
  class SyncKeys extends WaAppStateMemoryStore {
    override async upsertSyncKeys(keys: readonly SyncKey[]) {
      const many = await super.upsertSyncKeys(keys);
      if (many > 0) for (const key of keys) kept.set("sync-key", bytesToHex(key.keyId), pack(key));
      return many;
    }
  }
  const store = new SyncKeys({ keys: [...rows.values()].map(unpack<SyncKey>), collections: {} });
  return () => store;
}

type Sent = Parameters<WaRetryMemoryStore["upsertOutboundMessage"]>[0];
/** What went out of late, as it was: a phone that couldn't open it asks for it again. */
class SentLately extends WaRetryMemoryStore {
  constructor(readonly kept: Pick<Kept<never>, "set" | "read">) {
    super(AGAIN_MS);
  }
  override async upsertOutboundMessage(record: Sent) {
    await super.upsertOutboundMessage(record);
    this.kept.set("sent", record.messageId, pack(record));
  }
  override async getOutboundMessage(id: string) {
    const known = await super.getOutboundMessage(id);
    if (known) return known;
    const [row] = await this.kept.read("sent", [id]);
    if (row) await super.upsertOutboundMessage(unpack<Sent>(row));
    return super.getOutboundMessage(id);
  }
}
