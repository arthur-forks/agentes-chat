/**
 * An account's certificate (ADR 0408 §5): opened once from the file a person gives, kept as a key and certificates of its
 * own, and signed with by the ways of the list. The key goes to the sealed field and from there to a signature or to a
 * connection the server makes: nothing here gives it to anyone else.
 */
import { constants, createPrivateKey, type KeyObject, sign, X509Certificate } from "node:crypto";
import { APP_CERTIFICATE_BYTES, type KeyWrapper } from "@agenteschat/adapters";
import type { SignatureScheme } from "@agenteschat/app";
import type { schema } from "@agenteschat/db";
import { openSecret, sealSecret } from "../../crypto";
import { ValidationError } from "../../errors";
import { refusal } from "../database/answers";
import { type OpensslAsked, runOpenssl } from "./openssl";

/** What is sealed of one, each in PEM. */
export interface KeptCertificate {
  key: string;
  certificate: string;
  /** Whoever signed it, the nearest first: as many as the file had. */
  chain: string[];
}
/** What anyone who may see the account reads of it. */
export interface CertificateFacts {
  /** The person or company it names, and who vouches for them. */
  subject: string;
  issuer: string;
  /** The holder's number, as Brazilian certificates carry it: a company's CNPJ, else a person's CPF. */
  taxId: string | null;
  from: string;
  to: string;
  /** SHA-256. */
  fingerprint: string;
}
export interface OpenedCertificate {
  kept: KeptCertificate;
  facts: CertificateFacts;
}

type FieldRow = typeof schema.workspaceAppAccountFields.$inferSelect;
/** Another than a typed value's: whatever a Version declares the field to be, no key opens as something its code reads. */
const aad = (orgId: string, accountId: string, field: string) =>
  `workspace-app-certificate|${orgId}|${accountId}|${field}`;

/** A field's columns for a certificate. */
export async function sealCertificate(
  wrapper: KeyWrapper,
  { orgId, accountId, field }: Pick<FieldRow, "orgId" | "accountId" | "field">,
  { kept, facts }: OpenedCertificate,
) {
  const sealed = await sealSecret(wrapper, JSON.stringify(kept), aad(orgId, accountId, field));
  return {
    certificate: facts,
    secretCiphertext: sealed.ciphertext,
    wrappedDataKey: sealed.wrappedDataKey,
    kekId: sealed.kekId,
  };
}
/** The certificate a field holds. Null: it holds none, or it doesn't open here. */
export async function keptCertificate(wrappers: KeyWrapper[], row: FieldRow): Promise<OpenedCertificate | null> {
  const { orgId, accountId, field, certificate: facts, secretCiphertext: ciphertext, wrappedDataKey, kekId } = row;
  if (!facts || !ciphertext || !wrappedDataKey || !kekId) return null;
  return openSecret(wrappers, { ciphertext, wrappedDataKey, kekId }, aad(orgId, accountId, field)).then(
    (kept) => ({ kept: JSON.parse(kept) as KeptCertificate, facts }),
    () => null,
  );
}
export const isExpired = ({ to }: Pick<CertificateFacts, "to">) => new Date(to).getTime() <= Date.now();

type Refused =
  | "password"
  | "unreadable"
  | "no_key"
  | "no_certificate"
  | "many_keys"
  | "dates"
  | "too_large"
  | "no_program";
const WHY: Record<Refused, string> = {
  password: "The password doesn't open this file",
  unreadable: "This isn't a certificate file the server can read",
  no_key: "The file has no private key",
  no_certificate: "The file has no certificate for its key",
  many_keys: "The file has more than one private key",
  dates: "The certificate is out of its dates",
  too_large: "The certificate file is too large",
  no_program: "This server has no openssl program, or one without its older algorithms, to open the file with",
};
const refused = (why: Refused) => new ValidationError(WHY[why], `workspace_app.certificate_${why}`);
/** Whose file it is, and for tests which program. */
type Opening = Pick<OpensslAsked, "orgId" | "program">;

const NAME_CHARS = 200;
/** Whom one of its names says: the person or company, else the organization, else all of it. */
function nameOf(distinguished: string): string {
  const parts = distinguished.split("\n");
  const part = (of: string) =>
    parts
      .filter((one) => one.startsWith(`${of}=`))
      .at(-1)
      ?.slice(of.length + 1);
  const name = (part("CN") || part("O") || parts.join(", ")).replace(/\\(.)/g, "$1");
  return [...name.replace(/[\p{Cc}\p{Cf}]+/gu, " ").trim()].slice(0, NAME_CHARS).join("");
}

/** Brazil's numbers in `otherName`: what stands beside each is about a person, and stays in the certificate. */
const COMPANY = "2.16.76.1.3.3";
const PERSON = "2.16.76.1.3.1";
/** Bun reads no `otherName`. Null too where this doesn't: it is one more thing to show, and no reason to refuse a file. */
async function taxIdOf(certificate: X509Certificate, opening: Opening): Promise<string | null> {
  const parsed = async (der: Uint8Array) => {
    const ran = await runOpenssl({ args: ["asn1parse", "-inform", "DER"], stdin: der, ...opening });
    return "out" in ran ? ran.out.toString("utf8").split("\n") : [];
  };
  const lines = await parsed(certificate.raw);
  const at = lines.findIndex((line) => /OBJECT\s+:X509v3 Subject Alternative Name$/.test(line));
  const names = lines.slice(at + 1).find((line) => line.includes("OCTET STRING"));
  const [, hex] = (at !== -1 && /\[HEX DUMP\]:([0-9A-F]+)$/.exec(names ?? "")) || [];
  if (!hex) return null;
  const inside = await parsed(Buffer.from(hex, "hex"));
  const textOf = (number: string) => {
    const from = inside.findIndex((line) => line.trimEnd().endsWith(`:${number}`));
    const value = from === -1 ? undefined : inside.slice(from + 1).find((line) => line.includes("prim:"));
    const [, text = "", dump] = /STRING\s+(?::(.*)|\[HEX DUMP\]:([0-9A-F]+))$/.exec(value ?? "") ?? [];
    return dump ? Buffer.from(dump, "hex").toString("latin1") : text;
  };
  const [company] = /^[0-9A-Z]{12}\d{2}$/.exec(textOf(COMPANY).trim()) ?? [];
  // The date they were born, then the number.
  const [, person] = /^\d{8}(\d{11})/.exec(textOf(PERSON)) ?? [];
  return company ?? (person && !/^0+$/.test(person) ? person : null);
}

const PEM = /^-----BEGIN ([A-Z0-9 ]+)-----$[\s\S]*?^-----END \1-----$/gm;
/** What the file has, as the program prints it. */
async function unpack(file: Uint8Array, password: string, opening: Opening) {
  if (file.byteLength > APP_CERTIFICATE_BYTES) throw refused("too_large");
  if (file.byteLength === 0) throw refused("unreadable");
  // The program reads one line of so many bytes, and would take the beginning of a longer one for all of it.
  if (/[\0\r\n]/.test(password) || Buffer.byteLength(password) > 1000) throw refused("password");
  const open = (isOld: boolean) =>
    runOpenssl({
      args: ["pkcs12", ...(isOld ? ["-legacy"] : []), "-noenc", "-passin", "fd:3"],
      stdin: file,
      password,
      ...opening,
    });
  let ran = await open(true);
  // Installed without what reads the older files, it still opens the others.
  const lacksOld = "said" in ran && /unable to load provider/i.test(ran.said);
  if (lacksOld) ran = await open(false);
  if ("out" in ran) return ran.out.toString("utf8");
  if (ran.failed === "missing") throw refused("no_program");
  const { said } = ran as { said?: string };
  if (!said) throw refused("unreadable");
  if (/invalid password|maybe wrong password|bad decrypt/i.test(said)) throw refused("password");
  if (/unknown option|unrecognized flag/i.test(said) || (lacksOld && /unsupported/i.test(said)))
    throw refused("no_program");
  throw refused("unreadable");
}

/** The certificates that vouch for it, the nearest first, of the ones there are. */
function chainOf(leaf: X509Certificate, others: readonly X509Certificate[]): X509Certificate[] {
  const chain: X509Certificate[] = [];
  for (let last = leaf; ; ) {
    const next = others.find((one) => one !== leaf && !chain.includes(one) && last.checkIssued(one));
    if (!next) return chain;
    chain.push(next);
    last = next;
  }
}

/** Opens a file a person gave. Throws a `ValidationError` that says what is wrong with it. */
export async function openCertificateFile(
  file: Uint8Array,
  password: string,
  opening: Opening = {},
): Promise<OpenedCertificate> {
  const blocks = [...(await unpack(file, password, opening)).matchAll(PEM)].map(([pem, kind = ""]) => ({ pem, kind }));
  const keys = blocks.filter(({ kind }) => kind.endsWith("PRIVATE KEY"));
  const [key] = keys;
  if (!key) throw refused("no_key");
  if (keys.length > 1) throw refused("many_keys");
  let opened: KeyObject;
  let all: X509Certificate[];
  try {
    opened = createPrivateKey(key.pem);
    all = blocks.filter(({ kind }) => kind === "CERTIFICATE").map(({ pem }) => new X509Certificate(pem));
  } catch {
    // A curve or a kind of key that nothing here connects or signs with.
    throw refused("unreadable");
  }
  const leaf = all.find((one) => one.checkPrivateKey(opened));
  if (!leaf) throw refused("no_certificate");
  const [from, to] = [new Date(leaf.validFrom), new Date(leaf.validTo)];
  const now = Date.now();
  if (!(from.getTime() <= now && now < to.getTime())) throw refused("dates");
  return {
    kept: { key: key.pem, certificate: leaf.toString(), chain: chainOf(leaf, all).map(String) },
    facts: {
      subject: nameOf(leaf.subject),
      issuer: nameOf(leaf.issuer),
      taxId: await taxIdOf(leaf, opening),
      from: from.toISOString(),
      to: to.toISOString(),
      fingerprint: leaf.fingerprint256,
    },
  };
}

/** Packed anew as a file, with whoever signed it, that this password opens. Null: no program here makes one. */
export async function packCertificate(
  { key, certificate, chain }: KeptCertificate,
  password: string,
  opening: Opening,
): Promise<Buffer | null> {
  const stdin = Buffer.from([key, certificate, ...chain].join("\n"));
  const ran = await runOpenssl({ args: ["pkcs12", "-export", "-passout", "fd:3"], stdin, password, ...opening });
  return "out" in ran ? ran.out : null;
}

/** As a connection of the server's takes it: with whoever signed it, for a service that knows only the last of them. */
export const shownAs = ({ key, certificate, chain }: KeptCertificate) => ({
  key,
  cert: [certificate, ...chain].join("\n"),
});

const PKCS1 = { keyType: "rsa", padding: constants.RSA_PKCS1_PADDING };
const PSS = {
  keyType: "rsa",
  padding: constants.RSA_PKCS1_PSS_PADDING,
  saltLength: constants.RSA_PSS_SALTLEN_DIGEST,
};
const ECDSA = { keyType: "ec" };
/** The ways an app may have something signed, and the kind of key each takes. */
const SCHEMES: Record<SignatureScheme, { digest: string; keyType: string; padding?: number; saltLength?: number }> = {
  "rsa-pkcs1-sha256": { digest: "sha256", ...PKCS1 },
  "rsa-pkcs1-sha384": { digest: "sha384", ...PKCS1 },
  "rsa-pkcs1-sha512": { digest: "sha512", ...PKCS1 },
  "rsa-pss-sha256": { digest: "sha256", ...PSS },
  "rsa-pss-sha384": { digest: "sha384", ...PSS },
  "rsa-pss-sha512": { digest: "sha512", ...PSS },
  // Old, and what the schema of Brazil's invoices asks for.
  "rsa-pkcs1-sha1": { digest: "sha1", ...PKCS1 },
  "ecdsa-sha256": { digest: "sha256", ...ECDSA },
  "ecdsa-sha384": { digest: "sha384", ...ECDSA },
  "ecdsa-sha512": { digest: "sha512", ...ECDSA },
};

/** Signs these bytes, the digest of them included. One of an elliptic curve comes in DER, as `openssl` makes it. */
export function signWith({ key }: Pick<KeptCertificate, "key">, scheme: string, bytes: Uint8Array): Uint8Array {
  const way = Object.hasOwn(SCHEMES, scheme) ? SCHEMES[scheme as SignatureScheme] : undefined;
  const no = () => refusal("scheme_refused", { what: scheme.slice(0, 100) });
  if (!way) throw no();
  const { digest, keyType, ...options } = way;
  const opened = createPrivateKey(key);
  if (opened.asymmetricKeyType !== keyType) throw no();
  try {
    return new Uint8Array(sign(digest, bytes, { key: opened, ...options }));
  } catch {
    // An RSA key too short for the digest.
    throw no();
  }
}
