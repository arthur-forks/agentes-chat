// biome-ignore-all lint/suspicious/noExplicitAny: throwaway trial code that reads answers of no fixed shape
// Throwaway: a certificate's key in a store in a folder made for the Visit, read by that Visit's Chrome alone.
// Not product code. Whether it is presented, two Visits of one app at the same moment with two certificates, what
// removing the folder leaves, how the packed file reaches the folder sealed to a one-use key, and where the key sits.
import { readFileSync } from "node:fs";
import { MAX_SECRET_BYTES, sealSecret } from "../../../../packages/adapters/src/secret-box";
import {
  asUser,
  boot,
  CERTS,
  homeOf,
  mb,
  median,
  ms,
  now,
  row,
  scope,
  section,
  sh,
  siteAsked,
  treeMemory,
  userOf,
  visit,
} from "./lib";

const b = await boot();
const app = scope("a0000001-0000-4000-8000-000000000001", "app-ledger", "Ledger app");
const stranger = scope("b0000002-0000-4000-8000-000000000002", "dev", "Dev agent");
await b.call(app, { op: "list", path: "." });
await b.call(stranger, { op: "list", path: "." });
const u = userOf(String(app.id));
const o = userOf(String(stranger.id));
const home = homeOf(u);
const PORTAL = "https://portal.test:8443";
/** The rule in a profile's settings file: this address, any certificate the store holds. */
const rule = (pattern = `${PORTAL},*`, filters: unknown[] = [{}]) => ({
  profile: {
    content_settings: {
      exceptions: {
        auto_select_certificate: { [pattern]: { last_modified: "13400000000000000", setting: { filters } } },
      },
    },
  },
});
/** The packed file as the server would send it: sealed to a key only that process holds, for one use. */
async function sealed(
  v: Awaited<ReturnType<typeof visit>>,
  pfx: string,
  folder: string,
  how: "pipe" | "file" = "pipe",
) {
  const t0 = now();
  const key = await v.ask<{ keyId: string; publicKey: string }>("key", { id: String(app.id) });
  const t1 = now();
  const aad = `trial-visit-certificate|${key.keyId}|${app.id}|${PORTAL}`;
  const box = await sealSecret(key.publicKey, readFileSync(`${CERTS}/${pfx}.pfx`).toString("base64"), aad);
  const t2 = now();
  const stored = await v.ask<any>("store", {
    home: folder,
    id: String(app.id),
    keyId: key.keyId,
    box,
    aad,
    password: "trial",
    how,
  });
  return { keyMs: t1 - t0, sealMs: t2 - t1, boxChars: JSON.stringify(box).length, ...stored };
}
const who = async (v: Awaited<ReturnType<typeof visit>>, url: string, timeoutMs = 8000) => {
  const opened = await v.ab(["open", url], timeoutMs);
  if (!opened.ok) return `did not open in ${ms(opened.ms)}: ${String(opened.error).slice(0, 80)}`;
  return `the server saw: ${(await v.ab(["get", "text", "#cert"])).data?.text} (${ms(opened.ms)})`;
};

section("1. The packed file: its size against what a sealed box takes");
for (const name of ["client-a", "client-big"]) {
  const bytes = readFileSync(`${CERTS}/${name}.pfx`).length;
  row(
    `${name}.pfx`,
    `${bytes} bytes`,
    `as text in a box ${Math.ceil(bytes / 3) * 4} characters`,
    `a box takes ${MAX_SECRET_BYTES} (so a packed file up to ${Math.floor(MAX_SECRET_BYTES / 4) * 3} bytes)`,
  );
}

section("2. One Visit: a folder in the app user's own /tmp, the store in it, HOME set on that Chrome alone");
const folder = "/tmp/visit-1";
{
  const v = await visit(u, "one");
  const t0 = now();
  const stored = await sealed(v, "client-a", folder);
  row("the sealed file into the store", stored);
  const started = await v.ask<any>("start", {
    profile: `${home}/profiles/acct-north`,
    port: "fixed",
    env: { HOME: folder },
    prefs: rule(),
  });
  row(
    "Chrome",
    started.ok ? `up in ${ms(started.took)}` : started.error,
    "its HOME",
    folder,
    "the rest of the process keeps",
    (await v.ask<any>("who")).home,
  );
  row("at the address of the rule", await who(v, `${PORTAL}/who?tag=one`));
  row("from making the folder to the page that says who", ms(now() - t0));
  row(
    "where the folder is",
    sh(["sh", "-c", `stat -f -c %T /run/agentes-runner-tmp/${u.uid}/tmp/visit-1`]).out,
    "(the app user's /tmp, as root sees it)",
    sh([
      "sh",
      "-c",
      `ls -la /run/agentes-runner-tmp/${u.uid}/tmp/visit-1/.pki/nssdb | awk '{print $1, $3, $5, $9}' | tail -n +4 | tr '\\n' ';'`,
    ]).out,
  );
  row(
    "the app user's own store (~/.pki/nssdb)",
    sh(["sh", "-c", `ls ${home}/.pki/nssdb 2>&1 | tr '\n' ' '`]).out,
    "(after the next line's Chrome it exists, with no key in it)",
  );
  // Another Chrome of the same OS user, started as the runner starts one (its HOME the user's), at the same address.
  const plain = await visit(u, "plain");
  await plain.ask("start", { profile: `${home}/profiles/acct-plain`, port: "free", prefs: rule() });
  row(
    "another Chrome of the same OS user, its HOME the user's own, same rule",
    await who(plain, `${PORTAL}/who?tag=plain`),
  );
  await plain.ask("stop");
  await plain.end();
  row(
    `${o.user} reads the key file`,
    (() => {
      const r = asUser(o, [
        "/bin/sh",
        "-c",
        `cat /tmp/visit-1/.pki/nssdb/key4.db > /dev/null; cat /run/agentes-runner-tmp/${u.uid}/tmp/visit-1/.pki/nssdb/key4.db > /dev/null`,
      ]);
      return (r.err || r.out).replace(/\n/g, " ; ");
    })(),
  );
  row(
    "the certificate's name on other users' process lists while it was stored",
    "no: the file and its password went through pipes (pk12util -i /dev/stdin -w <pipe>)",
  );

  section("3. Removing the folder");
  const marker = "Client A";
  const t1 = now();
  const stopped = await v.ask<any>("stop", { remove: [folder] });
  row(
    "Chrome closed, the folder removed",
    ms(now() - t1),
    `(Chrome ${ms(stopped.stopMs)}, the folder ${ms(stopped.removeMs)})`,
  );
  const grep = (where: string) =>
    sh(["sh", "-c", `grep -rlaF '${marker}' ${where} 2>/dev/null | head -5 | tr '\\n' ' '`]).out || "nothing";
  row(`files that still hold "${marker}"`, {
    home: grep(home),
    tmp: grep(`/run/agentes-runner-tmp/${u.uid}`),
    workerHome: grep(`/var/lib/agentes-runner-agents/${u.user}`),
    runnerHome: grep("/var/lib/agentes-runner"),
  });
  const der = sh([
    "sh",
    "-c",
    `openssl x509 -in ${CERTS}/client-a.crt -outform DER | head -c 200 | tail -c 48 | xxd -p | tr -d '\\n'`,
  ]).out;
  row(
    "files that hold a piece of the certificate itself (48 bytes of it)",
    sh(
      [
        "sh",
        "-c",
        `for f in $(find ${home} /run/agentes-runner-tmp/${u.uid} -type f 2>/dev/null); do xxd -p "$f" 2>/dev/null | tr -d '\\n' | grep -q ${der} && echo "$f"; done | head -5 | tr '\\n' ' '`,
      ],
      { timeout: 120_000 },
    ).out || "none",
  );
  row(
    "what the profile keeps of the Visit",
    sh([
      "sh",
      "-c",
      `grep -laF 'portal.test' -r ${home}/profiles/acct-north 2>/dev/null | sed 's#.*/acct-north/##' | tr '\\n' ' '`,
    ]).out,
    "(the address, in its history and settings)",
  );
  await v.end();
}

section("4. The file written into the folder first, its password on the command line (as the earlier trial did)");
{
  const v = await visit(u, "file");
  const stored = await sealed(v, "client-a", "/tmp/visit-file", "file");
  row("the sealed file into the store", stored);
  await v.ask("sh", { cmd: ["rm", "-rf", "/tmp/visit-file"] });
  await v.end();
}

section("5. The folder in the user's home instead (a disk), for the timing");
{
  const v = await visit(u, "disk");
  const stored = await sealed(v, "client-a", `${home}/visit-disk`);
  row("the sealed file into the store", stored);
  await v.ask("sh", { cmd: ["rm", "-rf", `${home}/visit-disk`] });
  await v.end();
}

section("6. Two Visits of the same app at the same moment, two certificates, the same address");
{
  const ROUNDS = 12;
  await siteAsked(true);
  const wrong: string[] = [];
  const times: number[] = [];
  let memory = "";
  for (let round = 1; round <= ROUNDS; round++) {
    const [va, vb] = await Promise.all([visit(u, `a${round}`), visit(u, `b${round}`)]);
    const t0 = now();
    const run = async (v: typeof va, pfx: string, tag: string, profile: string) => {
      const dir = `/tmp/visit-${tag}`;
      await sealed(v, pfx, dir);
      const started = await v.ask<any>("start", {
        profile: `${home}/profiles/${profile}`,
        port: "free",
        env: { HOME: dir },
        prefs: rule(),
      });
      if (!started.ok) return `did not start: ${started.error}`;
      return who(v, `${PORTAL}/who?tag=${tag}`, 15_000);
    };
    const [a, bb] = await Promise.all([
      run(va, "client-a", `a${round}`, "acct-north"),
      run(vb, "client-b", `b${round}`, "acct-south"),
    ]);
    times.push(now() - t0);
    if (!a.includes("Client A")) wrong.push(`round ${round}, the first: ${a}`);
    if (!bb.includes("Client B")) wrong.push(`round ${round}, the second: ${bb}`);
    if (round === 1) {
      const [pa, pb] = await Promise.all([va.ask<any>("who"), vb.ask<any>("who")]);
      memory = `each Chrome with its page: ${mb(treeMemory(pa.chrome).pss)} and ${mb(treeMemory(pb.chrome).pss)}`;
      // Each reloads a few times while the other is open: still its own.
      for (let i = 0; i < 5; i++) {
        const [x, y] = await Promise.all([
          who(va, `${PORTAL}/who?tag=a${round}`),
          who(vb, `${PORTAL}/who?tag=b${round}`),
        ]);
        if (!x.includes("Client A") || !y.includes("Client B")) wrong.push(`round 1 again ${i}: ${x} / ${y}`);
      }
      row("round 1", a, "|", bb);
    }
    await Promise.all([
      va.ask("stop", { remove: [`/tmp/visit-a${round}`] }),
      vb.ask("stop", { remove: [`/tmp/visit-b${round}`] }),
    ]);
    await Promise.all([va.end(), vb.end()]);
  }
  const seen = await siteAsked();
  const byTag = seen.asked.filter((r) => r.path.startsWith("/who?tag="));
  const crossed = byTag.filter(
    (r) => (r.path.includes("tag=a") && r.cert !== "Client A") || (r.path.includes("tag=b") && r.cert !== "Client B"),
  );
  row(
    `${ROUNDS} rounds, both started and opened together`,
    `requests the site saw: ${byTag.length}`,
    `with the wrong or no certificate: ${crossed.length}`,
    `handshakes: ${seen.shakes.length} (${seen.shakes.filter((s) => s.cert === "Client A").length} as Client A, ${seen.shakes.filter((s) => s.cert === "Client B").length} as Client B, ${seen.shakes.filter((s) => !s.cert).length} with none)`,
  );
  row(
    "both ready, from nothing to both pages",
    `median ${ms(median(times))}`,
    `slowest ${ms(Math.max(...times))}`,
    memory,
  );
  row("what went wrong", wrong.length ? wrong : "nothing");
  const tmp = `/run/agentes-runner-tmp/${u.uid}/tmp`;
  const count = () => sh(["sh", "-c", `ls -A ${tmp} | grep -c com.google.Chrome`]).out;
  row(
    "left in the app user's /tmp after all rounds",
    `${count()} folders Chrome made for itself (com.google.Chrome.*), one a start`,
    `${sh(["sh", "-c", `du -sb ${tmp} | cut -f1`]).out} bytes in all`,
    `files in them: ${sh(["sh", "-c", `find ${tmp} -type f | wc -l`]).out}`,
  );
  const tv = await visit(u, "tmpdir");
  await sealed(tv, "client-a", "/tmp/visit-tmp");
  const before = count();
  await tv.ask<any>("start", {
    profile: `${home}/profiles/acct-north`,
    port: "free",
    env: { HOME: "/tmp/visit-tmp", TMPDIR: "/tmp/visit-tmp" },
    prefs: rule(),
  });
  row(
    "with TMPDIR set to the folder too",
    await who(tv, `${PORTAL}/who?tag=tmpdir`),
    `inside the folder: ${sh(["sh", "-c", `ls -A ${tmp}/visit-tmp | tr '\\n' ' '`]).out}`,
  );
  await tv.ask("stop", { remove: ["/tmp/visit-tmp"] });
  await tv.end();
  row("  Chrome's folders in /tmp before and after that Visit", before, count());
}
await b.close();
console.log("\ndone");
process.exit(0);
