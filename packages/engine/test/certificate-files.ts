/**
 * Certificate files as the authorities' tools make them, made here as a test runs and kept in no file of the repository.
 * The program that makes them is the one that opens them in the server, and the second tool that checks a signature.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** CI has it. A computer without it leaves these tests out. */
export const hasOpenssl = !!process.env.CI || Bun.which("openssl") !== null;

export function openssl(args: string[], input?: string | Uint8Array): Buffer {
  const { status, stdout, stderr, error } = spawnSync("openssl", args, { input, maxBuffer: 1 << 24 });
  if (error) throw error;
  if (status !== 0) throw new Error(`openssl ${args[0]}: ${stderr}`);
  return stdout;
}

/** Files that are gone once `use` is done. `at`: where one of a name is. */
export function withFiles<T>(files: Record<string, string | Uint8Array>, use: (at: (name: string) => string) => T): T {
  const folder = mkdtempSync(join(tmpdir(), "agentes-certificate-"));
  const at = (name: string) => join(folder, name);
  try {
    for (const [name, content] of Object.entries(files)) writeFileSync(at(name), content, { mode: 0o600 });
    return use(at);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

export interface MadeCertificate {
  key: string;
  certificate: string;
}
export type KeyKind = "rsa" | "P-256" | "P-384" | "P-521" | "secp256k1" | "ed25519" | "rsa-pss";
export interface CertificateOptions {
  name?: string;
  kind?: KeyKind;
  /** A key made before, for where many are made and only their names tell them apart. */
  key?: string;
  /** Who signs it. Left out: itself. */
  by?: MadeCertificate;
  /** From and to. */
  dates?: [Date, Date];
  /** What openssl's `subjectAltName` takes, as Brazilian certificates carry the holder's number. */
  alt?: string;
  isAuthority?: boolean;
}
const algorithm = (kind: KeyKind) =>
  kind === "rsa" || kind === "rsa-pss"
    ? ["-algorithm", kind === "rsa" ? "RSA" : "RSA-PSS", "-pkeyopt", "rsa_keygen_bits:2048"]
    : kind === "ed25519"
      ? ["-algorithm", "ED25519"]
      : ["-algorithm", "EC", "-pkeyopt", `ec_paramgen_curve:${kind}`];
/** As `20301231235959Z`. */
const stamp = (date: Date) => date.toISOString().replace(/[-:T]|\.\d+/g, "");

export function makeCertificate({
  name = "/C=BR/O=Example Ltda/CN=Example Ltda",
  kind = "P-256",
  key = openssl(["genpkey", ...algorithm(kind)]).toString(),
  by,
  dates = [new Date(Date.now() - 86_400_000), new Date(Date.now() + 365 * 86_400_000)],
  alt,
  isAuthority = false,
}: CertificateOptions = {}): MadeCertificate {
  const request = withFiles({ key, config: "[req]\ndistinguished_name=dn\n[dn]\n" }, (at) =>
    openssl(["req", "-new", "-utf8", "-key", at("key"), "-subj", name, "-config", at("config")]),
  );
  const extensions = [
    `basicConstraints=CA:${isAuthority ? "TRUE" : "FALSE"}`,
    ...(alt ? [`subjectAltName=${alt}`] : []),
  ];
  // `ca` and not `req`: it is the one that takes any dates in every version of the program that people have.
  const serial = `01${crypto.randomUUID().replaceAll("-", "")}\n`;
  const files = { key: by?.key ?? key, by: by?.certificate ?? "", request, serial, database: "" };
  const certificate = withFiles(files, (at) => {
    const config = ["[ca]", "default_ca=it", "[it]", `database=${at("database")}`, `new_certs_dir=${at("")}`];
    config.push(
      `serial=${at("serial")}`,
      "default_md=default",
      "policy=any",
      "unique_subject=no",
      "[any]",
      "commonName=optional",
    );
    writeFileSync(at("config"), [...config, "[ext]", ...extensions, ""].join("\n"));
    return openssl([
      ...["ca", "-batch", "-notext", "-preserveDN", "-config", at("config"), "-extensions", "ext"],
      ...["-in", at("request"), "-startdate", stamp(dates[0]), "-enddate", stamp(dates[1]), "-keyfile", at("key")],
      ...(by ? ["-cert", at("by")] : ["-selfsign"]),
    ]).toString();
  });
  return { key, certificate };
}

export interface Packing {
  password?: string;
  /** What else is in the file, such as whoever signed it. */
  chain?: string[];
  /** `old`: RC2 and 3DES, as the authorities' tools still make. `modern`: AES. `bare`: with nothing that proves the password. */
  as?: "old" | "modern" | "bare";
  /** Without the key, or without the certificate. */
  without?: "key" | "certificate";
}
/** A `.pfx` of them. */
export function packCertificate(
  { key, certificate }: MadeCertificate,
  { password = "", chain = [], as = "modern", without }: Packing = {},
): Uint8Array {
  return withFiles({ key, certificate, chain: chain.join("\n"), password: `${password}\n` }, (at) => {
    openssl([
      ...["pkcs12", "-export", "-out", at("out"), "-passout", `file:${at("password")}`],
      ...(without === "certificate" ? ["-nocerts"] : ["-in", at("certificate")]),
      ...(without === "key" ? ["-nokeys"] : ["-inkey", at("key")]),
      ...(chain.length > 0 ? ["-certfile", at("chain")] : []),
      ...(as === "old" ? ["-legacy"] : as === "bare" ? ["-nomac"] : []),
    ]);
    return new Uint8Array(readFileSync(at("out")));
  });
}

/** One value of DER: where what it holds begins, and where it ends. */
function valueAt(bytes: Buffer, at: number) {
  const first = bytes[at + 1] as number;
  const isLong = first > 0x80;
  const begins = at + 2 + (isLong ? first - 0x80 : 0);
  const size = isLong ? bytes.readUIntBE(at + 2, first - 0x80) : first;
  return { begins, ends: begins + size };
}
function derOf(tag: number, ...parts: Uint8Array[]): Buffer {
  const held = Buffer.concat(parts);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(held.length);
  return Buffer.concat([Buffer.from([tag, 0x84]), size, held]);
}
/** Two files in one, which no option of `openssl` makes: both have to be `bare`. */
export function joinPacked(one: Uint8Array, other: Uint8Array): Uint8Array {
  /** The file, down to the list of what is in it. */
  const split = (file: Uint8Array) => {
    const bytes = Buffer.from(file);
    const version = valueAt(bytes, valueAt(bytes, 0).begins);
    const kind = valueAt(bytes, valueAt(bytes, version.ends).begins);
    const list = valueAt(bytes, valueAt(bytes, valueAt(bytes, kind.ends).begins).begins);
    return {
      version: bytes.subarray(version.begins - 2, version.ends),
      kind: bytes.subarray(kind.begins - 2, kind.ends),
      list: bytes.subarray(list.begins, list.ends),
    };
  };
  const { version, kind, list } = split(one);
  const both = derOf(0x04, derOf(0x30, list, split(other).list));
  return new Uint8Array(derOf(0x30, version, derOf(0x30, kind, derOf(0xa0, both))));
}
