/** A certificate file opened as a person adds it, and what is signed with it (ADR 0408 §5). */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AppRefusal } from "@agenteschat/adapters";
import { type KeptCertificate, openCertificateFile, signWith } from "../src/workspace-apps/accounts/certificates";
import { runOpenssl } from "../src/workspace-apps/accounts/openssl";
import {
  type CertificateOptions,
  hasOpenssl,
  joinPacked,
  type KeyKind,
  type MadeCertificate,
  makeCertificate,
  openssl,
  type Packing,
  packCertificate,
  withFiles,
} from "./certificate-files";

setDefaultTimeout(60_000);

const DAY = 86_400_000;
const codeOf = (opening: Promise<unknown>) =>
  opening.then(
    () => "opened",
    (error: { code?: string }) => error.code,
  );
const pemOf = (text: string) => text.replace(/\s+/g, "");

describe.skipIf(!hasOpenssl)("a certificate file", () => {
  const authority = makeCertificate({ name: "/C=BR/O=ICP-Example/CN=AC Example", isAuthority: true });
  const between = makeCertificate({ name: "/CN=AC Example Two", by: authority, isAuthority: true });
  const leaf = makeCertificate({ by: between });
  const chain = [authority.certificate, between.certificate];

  const packings: [string, Packing][] = [
    ["today's packing", { password: "right" }],
    ["the packing of older tools", { password: "right", as: "old" }],
    ["the older one with its chain", { password: "right", as: "old", chain }],
    ["a password with accents and signs", { password: `Olá "ç' $x\\` }],
    ["no password", {}],
    ["nothing that proves its password", { password: "right", as: "bare" }],
  ];
  test.each(packings)("opens in %s", async (_name, packing) => {
    const { kept, facts } = await openCertificateFile(packCertificate(leaf, packing), packing.password ?? "");
    expect(pemOf(kept.certificate)).toBe(pemOf(leaf.certificate));
    // The nearest first, whichever way the file has them.
    expect(kept.chain.map(pemOf)).toEqual(
      packing.chain ? [between, authority].map((one) => pemOf(one.certificate)) : [],
    );
    expect(facts).toMatchObject({ subject: "Example Ltda", issuer: "AC Example Two", taxId: null });
    // Of what a second tool says of it.
    const printed = openssl(["x509", "-noout", "-fingerprint", "-sha256"], leaf.certificate).toString();
    expect(printed).toContain(facts.fingerprint);
  });

  test.each<[string, CertificateOptions]>([
    ["RSA", { kind: "rsa" }],
    ["P-384", { kind: "P-384" }],
    ["P-521", { kind: "P-521" }],
  ])("opens with a key of %s", async (_name, options) => {
    const made = makeCertificate(options);
    const { kept } = await openCertificateFile(packCertificate(made, { password: "x", as: "old" }), "x");
    expect(pemOf(kept.certificate)).toBe(pemOf(made.certificate));
  });

  test("says whom it names, and the number a Brazilian one carries", async () => {
    const numbers = (alt: string) => makeCertificate({ name: "/O=Example, S.A./CN=Padaria São João, Ltda", alt });
    const company = numbers(
      [
        "otherName:2.16.76.1.3.4;OCTETSTRING:010119800000000019100000000000000000000000000",
        "otherName:2.16.76.1.3.3;OCTETSTRING:00000000000191",
        "email:nf@example.com",
      ].join(","),
    );
    const person = numbers("otherName:2.16.76.1.3.1;PRINTABLESTRING:010119800000000019100000000000000000000000000");
    const open = async (made: MadeCertificate) => (await openCertificateFile(packCertificate(made), "")).facts;
    expect(await open(company)).toMatchObject({ subject: "Padaria São João, Ltda", taxId: "00000000000191" });
    // The rest of what stands there is about a person, and nobody asked for it.
    const facts = await open(person);
    expect(facts.taxId).toBe("00000000191");
    expect(JSON.stringify(facts)).not.toContain("01011980");
  });

  test("is refused in words of its own", async () => {
    const good = { password: "right" };
    const old = [new Date(Date.now() - 30 * DAY), new Date(Date.now() - DAY)] as [Date, Date];
    const early = [new Date(Date.now() + DAY), new Date(Date.now() + 30 * DAY)] as [Date, Date];
    const open = (file: Uint8Array, password = "right") => codeOf(openCertificateFile(file, password));
    for (const as of ["modern", "old", "bare"] as const)
      expect(await open(packCertificate(leaf, { ...good, as }), "wrong")).toBe("workspace_app.certificate_password");
    expect(await open(packCertificate(leaf, good), "")).toBe("workspace_app.certificate_password");
    expect(await open(packCertificate(leaf, good), "right\nand more")).toBe("workspace_app.certificate_password");

    const whole = packCertificate(leaf, good);
    for (const file of [
      new Uint8Array(),
      whole.slice(0, 200),
      crypto.getRandomValues(new Uint8Array(900)),
      Buffer.from(leaf.key + leaf.certificate),
    ])
      expect(await open(file)).toBe("workspace_app.certificate_unreadable");

    expect(await open(packCertificate(leaf, { ...good, without: "key" }))).toBe("workspace_app.certificate_no_key");
    expect(await open(packCertificate(leaf, { ...good, without: "certificate" }))).toBe(
      "workspace_app.certificate_no_certificate",
    );
    for (const dates of [old, early])
      expect(await open(packCertificate(makeCertificate({ dates }), good))).toBe("workspace_app.certificate_dates");
    const two = [leaf, makeCertificate()].map((one) => packCertificate(one, { ...good, as: "bare" }));
    expect(await open(joinPacked(two[0] as Uint8Array, two[1] as Uint8Array))).toBe(
      "workspace_app.certificate_many_keys",
    );
    expect(await open(new Uint8Array(65 * 1024))).toBe("workspace_app.certificate_too_large");
  });

  test("with a key that nothing here signs or connects with is refused as it is added", async () => {
    for (const kind of ["secp256k1", "rsa-pss"] as const)
      expect(await codeOf(openCertificateFile(packCertificate(makeCertificate({ kind })), ""))).toBe(
        "workspace_app.certificate_unreadable",
      );
  });

  test("without the program nothing is opened, and it says so", async () => {
    const file = packCertificate(leaf);
    expect(await codeOf(openCertificateFile(file, "", { program: null }))).toBe("workspace_app.certificate_no_program");
    expect(await codeOf(openCertificateFile(file, "", { program: "/nowhere/openssl" }))).toBe(
      "workspace_app.certificate_no_program",
    );
  });

  test("many at once are opened a few at a time, and each is itself", async () => {
    const made = Array.from({ length: 12 }, (_, i) => makeCertificate({ name: `/CN=Number ${i}` }));
    const opened = await Promise.all(made.map((one) => openCertificateFile(packCertificate(one), "")));
    expect(opened.map(({ facts }) => facts.subject)).toEqual(made.map((_, i) => `Number ${i}`));
  });
});

test("a workspace's files wait for one another, and never keep another workspace's waiting", async () => {
  // Stand-ins for the program, that end when they are told.
  const dir = await mkdtemp(join(tmpdir(), "certificates-"));
  const program = join(dir, "program");
  await writeFile(program, '#!/bin/sh\necho "$1" >> "$0.begun"\nwhile [ ! -e "$0.$1" ]; do sleep 0.02; done\n', {
    mode: 0o755,
  });
  const begun = async () => (await readFile(`${program}.begun`, "utf8").catch(() => "")).trim().split("\n").sort();
  const until = async (all: string[]) => {
    for (let i = 0; i < 200 && (await begun()).join() !== all.join(); i++) await Bun.sleep(20);
    expect(await begun()).toEqual(all);
  };
  try {
    const runs = ["a1", "a2", "a3", "a4", "a5", "b1"].map((name) =>
      runOpenssl({ args: [name], stdin: new Uint8Array(), orgId: name.slice(0, 1), program }),
    );
    await until(["a1", "b1"]);
    for (const name of ["b1", "a1"]) await writeFile(`${program}.${name}`, "");
    await until(["a1", "a2", "b1"]);
    for (const name of ["a2", "a3", "a4", "a5"]) await writeFile(`${program}.${name}`, "");
    await Promise.all(runs);
    await until(["a1", "a2", "a3", "a4", "a5", "b1"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

describe.skipIf(!hasOpenssl)("a signature", () => {
  const bytes = new TextEncoder().encode("<infNFe>what is signed, ção</infNFe>");
  const madeOf = async (kind: KeyKind): Promise<[MadeCertificate, KeptCertificate]> => {
    const made = makeCertificate({ kind });
    return [made, (await openCertificateFile(packCertificate(made), "")).kept];
  };
  /** What openssl says of it, which had no part in signing. */
  function isGood(made: MadeCertificate, signature: Uint8Array, digest: string, padding: string[] = []) {
    const key = openssl(["x509", "-noout", "-pubkey"], made.certificate);
    return withFiles({ key, signature, bytes }, (at) => {
      const args = ["dgst", `-${digest}`, "-verify", at("key"), "-signature", at("signature"), ...padding, at("bytes")];
      return openssl(args).toString().includes("Verified OK");
    });
  }

  test("of every way of RSA is one that openssl takes", async () => {
    const [made, kept] = await madeOf("rsa");
    const pss = ["-sigopt", "rsa_padding_mode:pss", "-sigopt", "rsa_pss_saltlen:digest"];
    for (const size of ["256", "384", "512"]) {
      expect(isGood(made, signWith(kept, `rsa-pkcs1-sha${size}`, bytes), `sha${size}`)).toBe(true);
      expect(isGood(made, signWith(kept, `rsa-pss-sha${size}`, bytes), `sha${size}`, pss)).toBe(true);
    }
    expect(isGood(made, signWith(kept, "rsa-pkcs1-sha1", bytes), "sha1")).toBe(true);
  });

  test("of every way of an elliptic curve is one that openssl takes", async () => {
    for (const kind of ["P-256", "P-384", "P-521"] as const) {
      const [made, kept] = await madeOf(kind);
      for (const size of ["256", "384", "512"])
        expect(isGood(made, signWith(kept, `ecdsa-sha${size}`, bytes), `sha${size}`)).toBe(true);
    }
  });

  test("in a way outside the list, or that its key can't, is refused", async () => {
    const [, rsa] = await madeOf("rsa");
    const [, curve] = await madeOf("P-256");
    const refused = (kept: KeptCertificate, scheme: string) => {
      try {
        signWith(kept, scheme, bytes);
        return null;
      } catch (error) {
        return error instanceof AppRefusal ? error.failure : error;
      }
    };
    for (const scheme of ["rsa-pkcs1-md5", "ecdsa-sha1", "rsa-pss-sha1", "none", "", "constructor", "RSA-SHA256"])
      for (const kept of [rsa, curve])
        expect(refused(kept, scheme)).toMatchObject({ code: "scheme_refused", what: scheme, retryable: false });
    expect(refused(rsa, "ecdsa-sha256")).toMatchObject({ code: "scheme_refused" });
    expect(refused(curve, "rsa-pkcs1-sha256")).toMatchObject({ code: "scheme_refused" });
  });
});
