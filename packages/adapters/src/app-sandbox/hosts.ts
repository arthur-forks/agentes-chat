/**
 * The outside hosts of a Workspace app (ADR 0408 §4): how one is named, in what an app declares and in what a person
 * approved, and which of them an address belongs to.
 */
import { isIP } from "node:net";
import { parse } from "tldts";

/** `*.` stands for one label: `*.example.com` is `api.example.com`, and neither `example.com` nor `a.b.example.com`. */
const ANY_LABEL = "*.";
const NAME = /^[a-z0-9_-]{1,63}(\.[a-z0-9_-]{1,63})*$/;

export type AppHostRead = { host: string } | { problem: string };

/** A host as an app's source writes it, in the one form it is kept and compared in: `Api.Example.com:443` is `api.example.com`. */
export function readAppHost(given: string): AppHostRead {
  const under = given.startsWith(ANY_LABEL);
  const written = under ? given.slice(ANY_LABEL.length) : given;
  const refused = (why: string) => ({ problem: `${JSON.stringify(given.slice(0, 200))} ${why}` });
  if (/[/\\?#@\s]/.test(written) || written === "")
    return refused('is no host: write its name alone, such as "api.example.com", with no https:// and no path');
  let url: URL;
  try {
    // Also writes a name of other letters as DNS has it, which is how a person has to read it to tell it from another.
    url = new URL(`https://${written}`);
  } catch {
    return refused('is no host: write a name such as "api.example.com", or "api.example.com:8443" for another port');
  }
  const name = url.hostname.replace(/\.$/, "");
  if (isIP(name.replace(/^\[|\]$/g, "")))
    return refused("is an IP address: name the host as its certificate does");
  if (name.length > 253 || !NAME.test(name)) return refused('is no host: write a name such as "api.example.com"');
  if (under && !isOnesOwn(name))
    return refused("is a host for anyone's sites: name each one, or declare publicWeb() for any public site");
  return { host: `${under ? ANY_LABEL : ""}${name}${url.port ? `:${url.port}` : ""}` };
}

/** Whether what is under a name is its owner's: anyone has a name under `com`, `co.uk` or `github.io`. */
function isOnesOwn(name: string): boolean {
  const { domain, isIcann, isPrivate } = parse(name, { allowPrivateDomains: true });
  return name.includes(".") && !((isIcann || isPrivate) && domain === null);
}

/** Whether a host, as `readAppHost` gives it, takes in another one or an address: `*.example.com` takes in `api.example.com`. */
export function hostTakesIn(host: string, other: string): boolean {
  if (host === other) return true;
  if (!host.startsWith(ANY_LABEL) || other.startsWith(ANY_LABEL)) return false;
  const dot = other.indexOf(".");
  return dot > 0 && other.slice(dot + 1) === host.slice(ANY_LABEL.length);
}

/** The host an https address belongs to, in the same form: a URL says its port only where it isn't 443. */
export const hostOf = ({ hostname, port }: URL): string => `${hostname.replace(/\.$/, "")}${port ? `:${port}` : ""}`;
