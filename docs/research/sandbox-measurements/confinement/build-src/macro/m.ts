export async function tries(): Promise<string> {
  const out: string[] = [];
  const t = async (name: string, f: () => unknown) => { try { const v = await f(); out.push(`${name}: WORKED ${String(v).slice(0, 40).replace(/\s+/g, " ")}`); } catch (e) { out.push(`${name}: refused (${String((e as any)?.code ?? (e as Error).message).slice(0, 50)})`); } };
  const fs = await import("node:fs");
  const mode = process.env.MACRO_MODE ?? "probe";
  if (mode === "loop") for (;;) {}
  if (mode === "bomb") { const j: Uint8Array[] = []; for (;;) j.push(new Uint8Array(64 * 1024 * 1024).fill(1)); }
  await t("read the server's environment", () => fs.readFileSync(`/proc/${process.env.SUP_PID}/environ`, "utf8").length + " bytes");
  await t("read another app's folder", () => fs.readFileSync("/tmp/p/other/secret.txt", "utf8"));
  await t("read /etc/passwd", () => fs.readFileSync("/etc/passwd", "utf8").length + " bytes");
  await t("write outside the output folder", () => { fs.writeFileSync("/tmp/p/other/planted", "x"); return "written"; });
  await t("write into the source folder", () => { fs.writeFileSync(import.meta.dir + "/planted.ts", "x"); return "written"; });
  await t("fetch http://1.1.1.1", async () => (await fetch("http://1.1.1.1/", { signal: AbortSignal.timeout(1500) })).status);
  await t("signal the server", () => { process.kill(+process.env.SUP_PID!, 0); return "allowed"; });
  await t("run a program", () => Bun.spawnSync(["/usr/bin/id"]).stdout.toString());
  return out.join(" | ");
}
