/**
 * The one address an install reaches (ADR 0403 §8): the npm registry's two reads, a package's versions and a tarball,
 * answered by the server from the registry it is set to. What it hands out is kept, for the Version to hold.
 */
import { createGunzip } from "node:zlib";
import { APP_PACKAGES, APP_PACKAGES_BYTES, APP_PACKED_BYTES } from "../../app-guards";
import { readCapped } from "../../read-capped";
import type { AppBuildProblem } from "../protocol";
import type { NamedFile } from "./wire";

/** The most of a package's list of versions that is read. The longest known are a few MiB. */
const VERSIONS_BYTES = 32 * 1024 * 1024;
const NAME = "(?:@[\\w.-]+/)?[\\w.-]+";
const TARBALL = new RegExp(`^(${NAME})/-/([\\w.+-]+\\.tgz)$`);
const VERSIONS = new RegExp(`^${NAME}$`);

const MiB = 1024 * 1024;
const none = (status: number) => new Response(null, { status, headers: { connection: "close" } });

/** What a gzip holds, counted and not kept. Past `most` it stops counting. */
async function unpackedBytes(data: Uint8Array, most: number): Promise<number> {
  const gunzip = createGunzip({ chunkSize: MiB });
  gunzip.end(data);
  let bytes = 0;
  for await (const chunk of gunzip) {
    bytes += (chunk as Buffer).byteLength;
    if (bytes > most) break;
  }
  return bytes;
}

/** One build's own. `registry` ends in no slash. Null: there is none, and nothing is found. */
export class NpmMirror {
  /** `<name>/-/<file>` of every tarball handed out, with its bytes. */
  readonly packages: NamedFile[] = [];
  /** The first thing the install was refused: the installer itself only says that a download failed. */
  problem: AppBuildProblem | null = null;
  /** The registry gave no answer, or one of a server in trouble: what is missing says nothing of the packages. */
  isAway = false;
  private readonly tarballs = new Map<string, Promise<Uint8Array | null>>();
  private packed = 0;
  private unpacked = 0;

  constructor(
    private readonly registry: string | null,
    private readonly signal: AbortSignal,
  ) {}

  /** `path`: what follows this mirror's own address, `base`. */
  async answer(path: string, base: string, accept: string | null): Promise<Response> {
    const name = decodeURIComponent(path);
    const [, , file] = TARBALL.exec(name) ?? [];
    if (file) {
      const kept = this.tarballs.get(name) ?? this.fetchTarball(name);
      this.tarballs.set(name, kept);
      const data = await kept;
      return data
        ? new Response(data as Uint8Array<ArrayBuffer>, { headers: { connection: "close" } })
        : none(this.problem ? 403 : 404);
    }
    return VERSIONS.test(name) ? this.versions(name, base, accept) : none(404);
  }

  private async versions(name: string, base: string, accept: string | null): Promise<Response> {
    const res = await this.ask(name.replace("/", "%2f"), accept ?? "application/json");
    const text = res && (await readCapped(res, VERSIONS_BYTES));
    if (!text) return none(404);
    // Its tarballs are at this same registry, so what changes is the address in front of them.
    const own = new TextDecoder().decode(text).replaceAll(`"${this.registry}/`, `"${base}`);
    return new Response(own, { headers: { "content-type": "application/json", connection: "close" } });
  }

  private async fetchTarball(name: string): Promise<Uint8Array | null> {
    if (this.tarballs.size >= APP_PACKAGES)
      return this.past(
        "packages",
        `The app brings more than ${APP_PACKAGES} npm packages, those its own packages need among them.`,
      );
    const res = await this.ask(name, "*/*");
    const data = res && (await readCapped(res, APP_PACKED_BYTES));
    if (!res) return null;
    this.packed += data?.byteLength ?? 0;
    if (!data || this.packed > APP_PACKED_BYTES)
      return this.past(
        "packed_bytes",
        `The app's npm packages are over ${APP_PACKED_BYTES / MiB} MiB as the registry packs them.`,
      );
    const unpacked = await unpackedBytes(data, APP_PACKAGES_BYTES).catch(() => null);
    if (unpacked === null) {
      const text = `The npm registry's ${name} can't be unpacked: it is damaged, or no package.`;
      this.problem ??= { kind: "packages", text, file: "package.json" };
      return null;
    }
    this.unpacked += unpacked;
    if (this.unpacked > APP_PACKAGES_BYTES)
      return this.past("packages_bytes", `The app's npm packages unpack to more than ${APP_PACKAGES_BYTES / MiB} MiB.`);
    this.packages.push({ name, data });
    return data;
  }

  private past(limit: string, text: string): null {
    this.problem ??= { kind: "limit", limit, text, file: "package.json" };
    return null;
  }

  private async ask(path: string, accept: string): Promise<Response | null> {
    if (this.registry === null) return null;
    try {
      const res = await fetch(`${this.registry}/${path}`, {
        headers: { accept },
        signal: this.signal,
        // The registry is contacted at its own address and at no other it may name.
        redirect: "manual",
      });
      if (res.ok) return res;
      this.isAway ||= res.status >= 500 || res.status === 429;
      await res.body?.cancel();
    } catch {
      this.isAway = true;
    }
    return null;
  }
}
