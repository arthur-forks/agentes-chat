/**
 * The Authoring package: what the code of a Workspace app imports. Builders that hold what they are given, `z`, and the
 * two errors. Everything the platform does for the code hangs off `ctx` (`types.ts`).
 */
import { z } from "zod";
import type {
  Account,
  AccountOptions,
  AgentNeed,
  App,
  Auth,
  BrowserNeed,
  CertificateField,
  ChannelNeed,
  Ctx,
  Definition,
  DirectoryNeed,
  Durable,
  DurableOptions,
  Fields,
  Firing,
  FolderNeed,
  Label,
  Listener,
  ListenerRun,
  PersonNeed,
  PlainField,
  Schedule,
  SecretField,
  Signature,
  SignatureSecret,
  SignIn,
  Step,
  Timing,
  Tool,
  ToolOptions,
  ToolTree,
  Webhook,
  WebhookOptions,
  WikiNeed,
} from "./types";

export { AppError, PlatformError } from "./runtime.js";
export * from "./types";
export { z };

/** For the `output` of a tool that answers with what `ctx.files.show` gave. */
export const shownFile = z.object({
  ref: z.string().nullable(),
  name: z.string(),
  type: z.string(),
  size: z.number().nullable(),
  width: z.number().optional(),
  height: z.number().optional(),
});

/** An app: the default export of its `index.ts`. */
export const defineApp = (definition: Definition): App => ({ app: definition });

/** What a handler answers: what its `output` takes, or anything where it declares none. */
type Answer<O extends z.ZodType> = z.input<O> | Promise<z.input<O>>;
type Handler<I extends z.ZodType, O extends z.ZodType> = (ctx: Ctx, input: z.output<I>) => Answer<O>;
const tool = <I extends z.ZodType, O extends z.ZodType>(
  kind: Tool["tool"],
  options: ToolOptions<I, O>,
  handler: Handler<I, O>,
) => ({ ...options, tool: kind, handler }) as unknown as Tool<I, O>;

/** A tool that only reads. */
export const query = <I extends z.ZodType, O extends z.ZodType = z.ZodType>(
  options: ToolOptions<I, O>,
  handler: Handler<I, O>,
): Tool<I, O> => tool("read", options, handler);
/** A tool that changes something. */
export const mutation = <I extends z.ZodType, O extends z.ZodType = z.ZodType>(
  options: ToolOptions<I, O>,
  handler: Handler<I, O>,
): Tool<I, O> => tool("change", options, handler);
/** Tools under names, nested at will: code and a page name one `orders.list`. */
export const router = <T extends ToolTree>(tools: T): T => tools;

export const need = {
  /** An agent the app may give work to. */
  agent: (options: Label): AgentNeed => ({ ...options, need: "agent" }),
  channel: (options: Omit<ChannelNeed, "need">): ChannelNeed => ({ ...options, need: "channel" }),
  person: (options: Label): PersonNeed => ({ ...options, need: "person" }),
  /** A browser on a connected computer, for the sites named. */
  browser: (options: Omit<BrowserNeed, "need">): BrowserNeed => ({ ...options, need: "browser" }),
  folder: (options: Label): FolderNeed => ({ ...options, need: "folder" }),
  wiki: (options: Label): WikiNeed => ({ ...options, need: "wiki" }),
  /** Who is in the workspace, their emails too with `emails`. */
  directory: (options: Omit<DirectoryNeed, "need">): DirectoryNeed => ({ ...options, need: "directory" }),
};

/** Credentials for one outside service, connected by a person and kept by the platform. */
export const account = <const S extends "app" | "person", F extends Fields, const M extends boolean = false>(
  options: AccountOptions<S, M, F>,
) => ({ ...options, many: options.many ?? false }) as unknown as Account<S, M>;
/** Fields a person types. */
export const secrets = <F extends Fields>(fields: F): Auth<F> => ({ auth: "secrets", fields });
/** Kept from the code, which gets a stand-in for it, unless it is `readable`. */
export function secret(options?: { label?: string; readable?: false }): SecretField<false>;
export function secret(options: { label?: string; readable: true }): SecretField<true>;
export function secret({ label, readable = false }: { label?: string; readable?: boolean } = {}): SecretField {
  return { field: "secret", label, readable };
}
/** Nothing secret, such as a user name. */
export const plain = ({ label }: { label?: string } = {}): PlainField => ({ field: "plain", label });
export const certificate = ({ label }: { label?: string } = {}): CertificateField => ({ field: "certificate", label });
/** A sign-in at the service. */
export const oauth2 = (signIn: SignIn): Auth<{ token: SecretField<false> }> => ({
  auth: "oauth2",
  signIn,
  fields: { token: { field: "secret", readable: false } },
});
/** A sign-in the app's own code makes and keeps, such as a paired device. */
// biome-ignore lint/complexity/noBannedTypes: no fields at all
export const held = (): Auth<{}> => ({ auth: "held", fields: {} });

/** Any public site, never with a credential. */
export const publicWeb = (): { publicWeb: true } => ({ publicWeb: true });

/** Work that outlasts a call: it goes on from the Step it was on. */
export const durable = <I extends z.ZodType>(
  options: DurableOptions<I>,
  body: (step: Step, input: z.output<I>) => Promise<unknown>,
) => ({ ...options, durable: true, body }) as Durable;

export const schedule = (timing: Timing, handler: (ctx: Ctx, firing: Firing) => Promise<void> | void): Schedule => ({
  ...timing,
  schedule: true,
  handler,
});

export const webhook = (options: WebhookOptions): Webhook => ({ ...options, webhook: true });
/** A signature of the raw body in a header. */
export const hmac = (options: { header: string; prefix?: string; secret: SignatureSecret }): Signature => ({
  ...options,
  signature: "hmac",
});
export const standardWebhooks = (options: { secret: SignatureSecret }): Signature => ({
  ...options,
  signature: "standard-webhooks",
});
/** The platform checks nothing: the code checks each call itself. */
export const none = (): Signature => ({ signature: "none" });
/** A secret the platform makes for this webhook and shows a person once. */
export const generated = (): { generated: true } => ({ generated: true });

/** Code that is always running, for a service that only speaks over an open connection. `keyed`: a copy for each key. */
export const listener = <const K extends boolean = false>(
  options: { keyed?: K },
  run: (ctx: Ctx, run: ListenerRun) => Promise<void>,
) => ({ listener: true, keyed: options.keyed ?? false, run }) as Listener<K>;
