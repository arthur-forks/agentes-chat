/**
 * An app's worker as a process of its own, for the tests that kill one: `runAppWorker` as `agentes-runner worker --app` runs
 * it, but for a Chrome whose names lead to the test's sites.
 */
import { runAppWorker } from "../../runner/worker";
import { CHROME, chromeTo, type SitePorts } from "./visit-sites";

interface Asked {
  appId: string;
  home: string;
  dir: string;
  ports: SitePorts;
}
const { ports, ...its } = JSON.parse(process.argv[2] ?? "") as Asked;
process.exitCode = await runAppWorker({
  ...its,
  ...{ input: process.stdin, output: process.stdout, log: () => {} },
  browser: { chrome: () => CHROME, startChrome: chromeTo(ports) },
  visits: { lookup: async () => ["203.0.113.7"], isPublic: () => true },
});
process.exit();
