/**
 * The monthly documents of `docs/examples/regulatory-process` in a real Chrome: the files that know the portals' pages, on
 * those pages over TLS, with the server's side and the runner a computer has. What goes wrong, and the people, are played in
 * `packages/engine/test/regulatory-process.test.ts`.
 */
import { afterAll, afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { handIn } from "../../../../packages/engine/test/assignments-app";
import { executionsSandbox } from "../../../../packages/engine/test/executions-app";
import { wordsOf } from "../../../../packages/engine/test/regulatory-portals";
import {
  HOUR,
  nthOf,
  type ProcessApp,
  processApp,
  zipOf,
} from "../../../../packages/engine/test/regulatory-process-app";
import { type Serve, standInBrowser } from "../../../../packages/engine/test/stand-in-browser";
import { runnerOf } from "./visit-runner";
import { canShowCertificates, canVisit, serveCertificateSites, serveSites } from "./visit-sites";

setDefaultTimeout(60_000);
const sandbox = executionsSandbox();
const over: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const end of over.splice(0).reverse()) await end();
});
afterAll(() => sandbox.close());

/** The app, with the portals on this computer's own ports and a Chrome that finds them there. */
async function inChrome(): Promise<ProcessApp> {
  let p: ProcessApp | undefined;
  const browserOf = (serve: Serve) => {
    // The revenue service asks whoever comes for a certificate.
    const signed = canShowCertificates
      ? serveCertificateSites(async (request, subject) => serve(request, subject))
      : undefined;
    const sites = serveSites((request) => serve(request, null), undefined, signed);
    over.push(async () => {
      await Promise.all([sites.stop(), signed?.stop()]);
    });
    const { call } = runnerOf(sites, over, () => (p as ProcessApp).a, { shows: canShowCertificates });
    return Object.assign(standInBrowser(serve), { call });
  };
  p = await processApp(sandbox, { browserOf });
  over.push(p.close);
  return p;
}

test.skipIf(!canVisit)(
  "a client is signed in at each portal, and the files that it downloads are in the draft",
  async () => {
    const p = await inChrome();
    // Without the programs that show a certificate, the two portals with a password.
    const papers = canShowCertificates ? (["revenue", "city", "fund"] as const) : (["city", "fund"] as const);
    await p.lendMail();
    await p.client({ id: "alder", papers: [...papers] });
    const { month } = await p.call("months.start");
    // The computer has places for two, so one of three may come back later.
    await p.pass(6 * HOUR);
    expect(await p.papers("alder", month)).toEqual(Object.fromEntries(papers.map((paper) => [paper, "got: itself"])));
    expect(p.portals.asks).toEqual([`alder ${month}`]);
    // It was still signed in as it came back for the statement.
    expect(p.portals.signIns).toBe(papers.length);
    const { zip } = zipOf(p.mail.drafts[0]?.raw ?? "");
    expect(
      Object.values(zip ?? {})
        .map((words) => words.split("\n")[1])
        .sort(),
    ).toEqual(papers.map((paper) => wordsOf(paper, "alder", month)).sort());
  },
);

test.skipIf(!canVisit)(
  "a page that changed is told from a slow one, and the agent chooses from its links",
  async () => {
    const p = await inChrome();
    const renamed = "Certificate of taxes on services (PDF)";
    p.portals.renamed.city = renamed;
    p.agent((request) => handIn({ link: nthOf(request, renamed) }));
    await p.client({ id: "birch", papers: ["city"] });
    const { month } = await p.call("months.start");
    await p.pass(HOUR);
    expect(await p.papers("birch", month)).toEqual({ city: "got: agent" });
    expect(p.portals.sent).toEqual([wordsOf("city", "birch", month)]);
  },
);

test.skipIf(!canVisit)("a password that the portal refuses is tried once, and left to a person", async () => {
  const p = await inChrome();
  await p.client({ id: "cedar", papers: ["city"] });
  p.portals.passwords.set("city cedar", "changed since");
  const { month } = await p.call("months.start");
  await p.pass(HOUR);
  expect((await p.open("cedar", month)).papers[0]).toMatchObject({ state: "hand", isAccount: true, tries: 1 });
});
