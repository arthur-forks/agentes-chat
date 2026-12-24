/**
 * What the server itself says to a service an app signs in at (ADR 0408 §6): its metadata read, a client registered, a code
 * or a refresh token traded. Every address passes the guard for outside addresses, no redirect is followed, and whatever
 * comes back is a stranger's: cut to a size, read field by field, and never shown with what was sent in it.
 */
import type { request as httpsRequest } from "node:https";
import {
  APP_ACCOUNT_FIELD_BYTES,
  APP_ACCOUNT_SAID_CHARS,
  APP_SIGN_IN_ANSWER_BYTES,
  APP_SIGN_IN_WAIT_MS,
  OutboundAddressError,
} from "@agenteschat/adapters";
import { readCapped } from "@agenteschat/adapters/read-capped";
import {
  AUTH_METHODS,
  answeredMethod,
  expectedIssuer,
  metadataAddresses,
  presentClient,
  refusalWords,
  refusesName,
  registeredMethod,
  registrationOf,
} from "../../connectors/oauth-mcp";
import { oneLine } from "../../mail/text";
import { publicHttpsFetch, type ResolveAddresses } from "../../net-guard";
import { redactCredentials } from "../../tool-detail";

export interface SignInWireDeps {
  /** For tests: the DNS and `node:https`' `request`. */
  resolve?: ResolveAddresses;
  request?: typeof httpsRequest;
}

/** The service gave no answer that says anything: it is away, busy, or broken. The sign-in is as it was. */
export class ServiceAway extends Error {
  constructor(
    readonly why: string,
    /** How long it asks to be left alone, where it said so. */
    readonly waitMs: number | null = null,
  ) {
    super(`the service didn't answer: ${why}`);
    this.name = "ServiceAway";
  }
}
/** The service said no. `said`: in its words, without anything that was sent. */
export class ServiceRefused extends Error {
  constructor(
    readonly said: string | null,
    /** It is the client it doesn't take, whoever signs in with it. */
    readonly isClient = false,
  ) {
    super("the service refused");
    this.name = "ServiceRefused";
  }
}

export interface SignInTokens {
  token: string;
  refresh: string | null;
  /** In milliseconds. Null: it didn't say, and came with nothing to renew it with. */
  lastsMs: number | null;
}
/** A client as the token address is shown it. */
export interface ClientShown {
  clientId: string;
  secret: string | null;
  /** Null: not known, so the form is tried first and then the header. */
  method: string | null;
}
/** Where a person who approved a sign-in read that it goes. */
export interface ApprovedHosts {
  hosts: readonly string[];
}
export interface ServiceMetadata {
  /** Who a code that comes back has to name (RFC 9207). */
  issuer: string;
  issuerRequired: boolean;
  authorizationUrl: string;
  tokenUrl: string;
  registrationUrl: string | null;
  authMethods: string[] | null;
  hasPkce: boolean;
}
export interface Registered {
  clientId: string;
  secret: string | null;
  method: string;
  name: string | null;
  secretExpiresAt: Date | null;
}

/** What a client id may be made of, and its secret: both go in a form or in a header. */
export const CLIENT_ID = /^[\x21-\x7e]{1,500}$/;
export const CLIENT_SECRET = /^[\x20-\x7e]{1,2000}$/;
/** What a token may be made of: it goes in a header. */
const isToken = (value: unknown): value is string =>
  typeof value === "string" && /^[\x21-\x7e]+$/.test(value) && value.length <= APP_ACCOUNT_FIELD_BYTES;

/** How long a token that doesn't say when it ends is taken to last, as most do. */
export const TOKEN_LASTS_MS = 3_600_000;
const MOST_MS = 10 * 365 * 24 * 3_600_000;
/** A word of a service's that says it is its own trouble (RFC 6749 §4.1.2.1), whatever status it comes with. */
const PASSING = new Set(["server_error", "temporarily_unavailable", "slow_down", "rate_limited", "ratelimited"]);
const REFUSED_CLIENT = new Set(["invalid_client", "unauthorized_client", "incorrect_client_credentials"]);

function waitOf(headers: Headers): number | null {
  const given = headers.get("retry-after")?.trim();
  if (!given) return null;
  const ms = /^\d{1,9}$/.test(given) ? Number(given) * 1000 : Date.parse(given) - Date.now();
  return ms > 0 ? ms : null;
}

interface Answered {
  status: number;
  text: string;
  /** Null: it is no JSON object. */
  body: Record<string, unknown> | null;
  waitMs: number | null;
}

export type SignInWire = ReturnType<typeof createSignInWire>;

export function createSignInWire({ resolve, request }: SignInWireDeps = {}) {
  const guards = {
    approved: publicHttpsFetch({ resolve, request }),
    // Nobody approved it: it reaches nothing of the operator's own network, whatever `OUTBOUND_ALLOW_*` opens.
    anySite: publicHttpsFetch({ resolve, request, internet: true }),
  };
  /** The way out to an address, of a service whose hosts a person approved. */
  const guardOf = (url: string, { hosts }: ApprovedHosts) =>
    guards[hosts.includes(new URL(url).host) ? "approved" : "anySite"];

  async function ask(
    url: string,
    init: RequestInit = {},
    { http = guards.approved, signal = AbortSignal.timeout(APP_SIGN_IN_WAIT_MS) } = {},
  ): Promise<Answered> {
    let response: Response;
    let bytes: Uint8Array | null;
    try {
      response = await http(url, { ...init, redirect: "manual", signal });
      bytes = await readCapped(response, APP_SIGN_IN_ANSWER_BYTES);
    } catch (error) {
      throw new ServiceAway(
        error instanceof OutboundAddressError ? "private" : signal.aborted ? "timed_out" : "unreachable",
      );
    }
    const { status, headers } = response;
    const waitMs = waitOf(headers);
    if (!bytes) throw new ServiceAway("too_large");
    if (status === 429) throw new ServiceAway("busy", waitMs ?? 60_000);
    if (status >= 500 || (status >= 300 && status < 400) || status === 408 || status === 425)
      throw new ServiceAway(`status ${status}`, waitMs);
    const text = new TextDecoder().decode(bytes);
    let body: unknown = null;
    try {
      body = JSON.parse(text);
    } catch {}
    const isObject = typeof body === "object" && body !== null && !Array.isArray(body);
    return { status, text, body: isObject ? (body as Record<string, unknown>) : null, waitMs };
  }

  /** What a refusal says, for a person to read: its `error` and `error_description`, with nothing of what was sent. */
  function saidOf(text: string, sent: readonly (string | null | undefined)[]): string | null {
    let words = refusalWords(text);
    // Before it is cut: a part of one would be found by nothing.
    for (const one of sent)
      if (one) for (const said of [one, encodeURIComponent(one)]) words = words.replaceAll(said, "•••");
    return oneLine(redactCredentials(words), APP_ACCOUNT_SAID_CHARS) || null;
  }

  async function trade(tokenUrl: string, client: ClientShown, form: Record<string, string>): Promise<SignInTokens> {
    const shown = presentClient(client);
    const { status, text, body } = await ask(tokenUrl, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json", ...shown.headers },
      body: new URLSearchParams({ ...form, ...shown.form }).toString(),
    });
    const { error, access_token: token, refresh_token: refresh, expires_in: seconds } = body ?? {};
    // Some say no with a 200.
    if (status >= 400 || error) {
      if (typeof error === "string" && PASSING.has(error)) throw new ServiceAway(error);
      const isClient = typeof error === "string" ? REFUSED_CLIENT.has(error) : status === 401;
      const { code, code_verifier, refresh_token } = form;
      throw new ServiceRefused(saidOf(text, [client.secret, code, code_verifier, refresh_token]), isClient);
    }
    // Neither a token nor a no: a page of some proxy's, say.
    if (!body) throw new ServiceAway("no_json");
    if (!isToken(token)) throw new ServiceRefused(null);
    const lasts = Number(seconds) * 1000;
    const renews = isToken(refresh) ? refresh : null;
    return {
      token,
      refresh: renews,
      lastsMs: lasts > 0 ? Math.min(lasts, MOST_MS) : renews ? TOKEN_LASTS_MS : null,
    };
  }

  return {
    /** Trades a code or a refresh token. `method`: how the service took the client. */
    async tokens(
      tokenUrl: string,
      client: ClientShown,
      form: Record<string, string>,
    ): Promise<SignInTokens & { method: string }> {
      const methods = client.method
        ? [client.method]
        : client.secret
          ? ["client_secret_post", "client_secret_basic"]
          : ["none"];
      for (const [at, method] of methods.entries()) {
        try {
          return { ...(await trade(tokenUrl, { ...client, method }, form)), method };
        } catch (error) {
          const isLast = at === methods.length - 1;
          if (isLast || !(error instanceof ServiceRefused) || !error.isClient) throw error;
        }
      }
      throw new ServiceRefused(null, true);
    },

    /**
     * What a service says of itself. Null: it says nothing at any of its places. `ServiceAway`: nor at one that didn't
     * answer.
     */
    async metadata(issuer: string, approved: ApprovedHosts): Promise<ServiceMetadata | null> {
      const by = { http: guardOf(issuer, approved), signal: AbortSignal.timeout(APP_SIGN_IN_WAIT_MS) };
      let away: ServiceAway | null = null;
      for (const url of metadataAddresses(issuer)) {
        const { status, body } = await ask(url, { headers: { accept: "application/json" } }, by).catch((error) => {
          if (!(error instanceof ServiceAway)) throw error;
          away ??= error;
          return { status: null, body: null };
        });
        if (status !== 200 || !body) continue;
        const { authorization_endpoint: authorizationUrl, token_endpoint: tokenUrl } = body;
        if (typeof authorizationUrl !== "string" || typeof tokenUrl !== "string") continue;
        const strings = (value: unknown) =>
          Array.isArray(value) ? value.filter((one): one is string => typeof one === "string") : null;
        const registration = body.registration_endpoint;
        return {
          issuer: expectedIssuer(issuer, { issuer: body.issuer as string }),
          issuerRequired: body.authorization_response_iss_parameter_supported === true,
          authorizationUrl,
          tokenUrl,
          registrationUrl:
            typeof registration === "string" && URL.parse(registration)?.protocol === "https:" ? registration : null,
          authMethods: strings(body.token_endpoint_auth_methods_supported),
          hasPkce: strings(body.code_challenge_methods_supported)?.includes("S256") ?? true,
        };
      }
      if (away) throw away;
      return null;
    },

    /**
     * Registers a client (RFC 7591). `asks` is called before each request, and may refuse it. `ServiceRefused`: the service
     * takes no such client.
     */
    async register(
      { registrationUrl, authMethods }: { registrationUrl: string; authMethods: string[] | null },
      approved: ApprovedHosts,
      { names, returnUrl, scope }: { names: readonly string[]; returnUrl: string; scope: string | null },
      asks: () => Promise<void>,
    ): Promise<Registered> {
      const method = registeredMethod(authMethods);
      for (const name of names) {
        await asks();
        const { status, text, body } = await ask(
          registrationUrl,
          {
            method: "POST",
            headers: { "content-type": "application/json", accept: "application/json" },
            body: JSON.stringify(registrationOf({ name, redirectUris: [returnUrl], method, scope })),
          },
          { http: guardOf(registrationUrl, approved) },
        );
        if (status >= 400) {
          if (refusesName(status, text) && name !== names.at(-1)) continue;
          throw new ServiceRefused(saidOf(text, []));
        }
        const { client_id: clientId, client_secret: secret, client_name: called, redirect_uris: returns } = body ?? {};
        const isClient = typeof clientId === "string" && CLIENT_ID.test(clientId);
        const isSecret =
          secret === undefined || secret === null || (typeof secret === "string" && CLIENT_SECRET.test(secret));
        const isOurs = !Array.isArray(returns) || returns.includes(returnUrl);
        if (!isClient || !isSecret || !isOurs) throw new ServiceRefused(null);
        const answered = answeredMethod(method, body ?? {});
        // One that proves itself with a secret it wasn't given proves nothing.
        if (answered !== "none" && !secret) throw new ServiceRefused(null);
        const ends = Number(body?.client_secret_expires_at) * 1000;
        const shownAs = typeof called === "string" ? oneLine(called.replace(/\p{C}/gu, " "), 200) : "";
        return {
          clientId,
          secret: typeof secret === "string" ? secret : null,
          method: AUTH_METHODS.includes(answered) ? answered : method,
          name: shownAs || null,
          secretExpiresAt: secret && ends > 0 && ends < 8.64e15 ? new Date(ends) : null,
        };
      }
      throw new ServiceRefused(null);
    },
  };
}
