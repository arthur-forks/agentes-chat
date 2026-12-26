/** A stand-in for the npm registry with packages of a test's own: no test reaches the public one. */

export interface StandInPackage {
  name: string;
  version?: string;
  /** By path in the package. Its `package.json` is written for it. */
  files?: Record<string, string>;
  dependencies?: Record<string, string>;
  /** More of its `package.json`. */
  more?: Record<string, unknown>;
  /** The registry is in trouble whenever it is asked for. */
  isOut?: true;
}

export async function npmRegistry(packages: readonly StandInPackage[], hostname = "127.0.0.1") {
  /** Every path asked for. */
  const asked: string[] = [];
  const tarballs = new Map<string, Uint8Array<ArrayBuffer>>();
  const versions = new Map<string, Record<string, object>>();
  const out = new Set(packages.filter(({ isOut }) => isOut).map(({ name }) => name));
  for (const { name, version = "1.0.0", files = {}, dependencies, more } of packages) {
    const manifest = { name, version, main: "index.js", dependencies, ...more };
    const all = { "package.json": JSON.stringify(manifest), ...files };
    const entries = Object.entries(all).map(([path, text]) => [`package/${path}`, text]);
    const data = await new Bun.Archive(Object.fromEntries(entries), { compress: "gzip" }).bytes();
    const file = `${name}/-/${name.split("/").at(-1)}-${version}.tgz`;
    tarballs.set(file, data);
    const integrity = `sha512-${new Bun.CryptoHasher("sha512").update(data).digest("base64")}`;
    versions.set(name, { ...versions.get(name), [version]: { ...manifest, dist: { tarball: file, integrity } } });
  }
  const server: Bun.Server<undefined> = Bun.serve({
    port: 0,
    hostname,
    fetch(req) {
      const path = decodeURIComponent(new URL(req.url).pathname.slice(1));
      asked.push(path);
      if (out.has(path)) return new Response("busy", { status: 503 });
      const tarball = tarballs.get(path);
      if (tarball) return new Response(tarball);
      const of = versions.get(path);
      if (!of) return new Response("{}", { status: 404 });
      const latest = Object.keys(of).at(-1);
      const text = JSON.stringify({ name: path, "dist-tags": { latest }, versions: of });
      return new Response(text.replaceAll('"tarball":"', `"tarball":"${server.url}`));
    },
  });
  return { url: `${server.url}`, asked, stop: () => server.stop(true) };
}
