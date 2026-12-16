// Prints what the preset returns for one compatibility date and set of flags, sorted into its four parts.
// Usage: bun preset-parts.ts <date> [flag,flag]
const HOME = process.env.PRESET_HOME ?? "/bench/deps/preset";
const { defineEnv } = await import(Bun.resolveSync("unenv", HOME));
const { getCloudflarePreset, nonPrefixedNodeModules } = await import(Bun.resolveSync("@cloudflare/unenv-preset", HOME));
const [date, flags = ""] = process.argv.slice(2);
const { env } = defineEnv({ presets: [getCloudflarePreset({ compatibilityDate: date, compatibilityFlags: flags.split(",").filter(Boolean) }), { alias: { debug: "debug" } }], npmShims: true });
const isBuiltin = (k: string) => k.startsWith("node:") || nonPrefixedNodeModules.includes(k);
const a = Object.entries(env.alias as Record<string, string>);
const bare = (k: string) => k.replace(/^node:/, "");
console.log(JSON.stringify({
  date, flags,
  builtinsNative: [...new Set(a.filter(([k, v]) => isBuiltin(k) && isBuiltin(v) && env.external.includes(v)).map(([k]) => bare(k)))].sort(),
  builtinsToFiles: Object.fromEntries(a.filter(([k, v]) => isBuiltin(k) && !(isBuiltin(v) && env.external.includes(v))).map(([k, v]) => [bare(k), v])),
  npm: Object.fromEntries(a.filter(([k]) => !isBuiltin(k))),
  inject: Object.fromEntries(Object.entries(env.inject).filter(([, v]) => v)),
  injectOff: Object.entries(env.inject).filter(([, v]) => !v).map(([k]) => k),
  polyfill: env.polyfill, external: env.external.length,
}));
