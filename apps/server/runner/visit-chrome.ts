/** Nothing listens there, and only root could: where a Visit's Chrome sends what is plain HTTP. */
const NOWHERE = "127.0.0.1:1";
/** Features off beside the ones of every browser: they take a plain address to its https one in place of refusing it. */
const FEATURES_OFF = ["HttpsUpgrades", "HttpsFirstBalancedModeAutoEnable"];
const [OFF, PROXY] = ["--disable-features=", "--proxy-server="];
/**
 * This computer by any name Chrome holds as safe as https. A page may open a plain `ws://` there, from a worker or another
 * site's frame too, and Chrome takes a WebSocket out by the way of https: nothing but the name can stop it.
 */
const THIS_COMPUTER = ["localhost", "*.localhost", "127.*", "::1", "::ffff:7f*"];

/**
 * Not a Visit's: with it the pages of the Visit before open again by themselves, and the one that came meanwhile is at
 * times lost to them. What only lasts as long as the browser is open is kept another way (`VisitPage.quit`).
 */
const RESTORE = "--restore-last-session";

/** The command line of an agent's Chrome as a Visit has it: plain HTTP goes nowhere, and nothing to this computer itself. */
export function visitChromeArgs(args: readonly string[]): string[] {
  const its = (flag: string) => args.find((arg) => arg.startsWith(flag))?.slice(flag.length);
  const proxy = its(PROXY) ?? "direct://";
  const others = args.filter(
    (arg) => ![OFF, PROXY, RESTORE, "--proxy-bypass-list="].some((flag) => arg.startsWith(flag)),
  );
  return [
    `${OFF}${[its(OFF), ...FEATURES_OFF].filter(Boolean).join(",")}`,
    `${PROXY}http=${NOWHERE};https=${proxy}`,
    // Loopback too, which Chrome lets past any proxy by itself.
    "--proxy-bypass-list=<-loopback>",
    // Through a proxy the names are the proxy's to find, and it may be on this computer itself.
    ...(proxy === "direct://"
      ? [`--host-resolver-rules=${THIS_COMPUTER.map((name) => `MAP ${name} ~NOTFOUND`).join(",")}`]
      : []),
    ...others,
  ];
}
