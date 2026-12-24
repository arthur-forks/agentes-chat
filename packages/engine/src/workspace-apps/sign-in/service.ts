/**
 * What "the same service" means where an app signs in at one (ADR 0408 §6): its authorization address, its token address and,
 * where the source names a discovery address, its issuer. Nothing here calls anything.
 */
import { createHash } from "node:crypto";
import type { schema } from "@agenteschat/db";
import type { ApprovedHosts } from "./wire";

export type AppSignIn = schema.AppSignIn;

/** The service a Sign-in client is for. */
export interface SignInService {
  /** Without its query, which is what one app asks of the service there. */
  authorizationUrl: string;
  /** Exactly as the source names it: a client's secret goes to it and to no other. */
  tokenUrl: string;
  issuer: string | null;
}

/**
 * The issuer a discovery address stands for: itself, or the one its metadata's own address is made from (RFC 8414 §3.1,
 * OpenID discovery §4.1).
 */
function issuerOf(discoveryUrl: string): string {
  const url = new URL(discoveryUrl);
  const [, before = "", after = ""] =
    /^(.*)\/\.well-known\/(?:oauth-authorization-server|openid-configuration)(\/.*)?$/.exec(url.pathname) ?? [];
  const path = url.pathname.includes("/.well-known/") ? `${before}${after}` : url.pathname;
  return `${url.origin}${path.replace(/\/$/, "")}`;
}

export function serviceOf({ authorizationUrl, tokenUrl, discoveryUrl }: AppSignIn): SignInService {
  const address = new URL(authorizationUrl);
  address.search = "";
  return { authorizationUrl: address.href, tokenUrl, issuer: discoveryUrl ? issuerOf(discoveryUrl) : null };
}

/** Whether a client saved for one service is one for another: a sign-in that names no issuer has none to compare. */
export const isFor = (client: SignInService, service: SignInService) =>
  client.authorizationUrl === service.authorizationUrl &&
  client.tokenUrl === service.tokenUrl &&
  (service.issuer === null || client.issuer === service.issuer);

/** Whether what was approved, or signed in with, takes in what is asked: the same addresses, and no scope beyond. */
export const takesInSignIn = (has: AppSignIn, asked: AppSignIn) =>
  has.authorizationUrl === asked.authorizationUrl &&
  has.tokenUrl === asked.tokenUrl &&
  (has.discoveryUrl ?? null) === (asked.discoveryUrl ?? null) &&
  asked.scopes.every((scope) => has.scopes.includes(scope));

/** What was approved with one more: at the same addresses, for every scope of the two. */
export function withSignIn(approved: readonly AppSignIn[], one: AppSignIn): AppSignIn[] {
  const isSame = (has: AppSignIn) => takesInSignIn(has, { ...one, scopes: [] });
  const scopes = new Set([...approved.filter(isSame).flatMap((has) => has.scopes), ...one.scopes]);
  return [...approved.filter((has) => !isSame(has)), { ...one, scopes: [...scopes] }];
}

/** Where a person signs in, by which screens name the service, and where the client's secret goes. */
export const hostsOf = ({ authorizationUrl, tokenUrl }: Pick<SignInService, "authorizationUrl" | "tokenUrl">) => ({
  host: new URL(authorizationUrl).host,
  tokenHost: new URL(tokenUrl).host,
});

/** The same two, as the way out asks for them. */
export function approvedHosts(service: Pick<SignInService, "authorizationUrl" | "tokenUrl">): ApprovedHosts {
  const { host, tokenHost } = hostsOf(service);
  return { hosts: [host, tokenHost] };
}

/**
 * The id of the client a person pastes for a service, for every app of the workspace or for one alone. It is worked out, so
 * that the return address, which has it, is there to copy before anything is saved and is the same one ever after.
 */
export function pastedClientId(orgId: string, appId: string | null, service: SignInService): string {
  const of = ["sign-in-client", orgId, appId, service.authorizationUrl, service.tokenUrl, service.issuer];
  const hash = createHash("sha256").update(JSON.stringify(of)).digest("hex");
  // As a UUID of version 8, whose bits are its maker's own (RFC 9562 §5.8).
  const variant = ((Number.parseInt(hash.slice(16, 18), 16) & 0x3f) | 0x80).toString(16);
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    `8${hash.slice(13, 16)}`,
    variant + hash.slice(18, 20),
    hash.slice(20, 32),
  ].join("-");
}

const SIGN_IN_RETURN_PATH = "/api/app/workspace-app-sign-in";
/** A client's own return address, on the server's own address (RFC 9700 §4.4.2.2). */
export const returnUrlOf = (publicUrl: string, clientId: string) =>
  `${new URL(publicUrl).origin}${SIGN_IN_RETURN_PATH}/${clientId}`;
