/** Nothing listens there, and only root could: where a Visit's Chrome sends what is plain HTTP. */
const NOWHERE = "127.0.0.1:1";
/** Features off beside the ones of every browser: they take a plain address to its https one in place of refusing it. */
const FEATURES_OFF = ["HttpsUpgrades", "HttpsFirstBalancedModeAutoEnable"];
const [OFF, PROXY] = ["--disable-features=", "--proxy-server="];

/** The command line of an agent's Chrome as a Visit has it: plain HTTP goes nowhere, by no exception. */
export function visitChromeArgs(args: readonly string[]): string[] {
  const its = (flag: string) => args.find((arg) => arg.startsWith(flag))?.slice(flag.length);
  const proxy = its(PROXY) ?? "direct://";
  const others = args.filter((arg) => ![OFF, PROXY, "--proxy-bypass-list="].some((flag) => arg.startsWith(flag)));
  return [
    `${OFF}${[its(OFF), ...FEATURES_OFF].filter(Boolean).join(",")}`,
    `${PROXY}http=${NOWHERE};https=${proxy}`,
    // Loopback too, which Chrome lets past any proxy by itself.
    "--proxy-bypass-list=<-loopback>",
    ...others,
  ];
}
