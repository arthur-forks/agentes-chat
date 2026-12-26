/**
 * The web app's weight before its first screen, against a budget: CI fails when a change makes the first load heavier
 * than it allows (a page's code pulled into the start, a big library imported where a lazy one was). Sizes are gzip,
 * as a browser downloads them. `bun scripts/bundle-budget.ts [dist]`; raise a number here only on purpose.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** KiB, gzip. */
export const BUDGET = {
  /**
   * The entry and every chunk index.html preloads with it: what runs before anything shows (785: an agent's face no
   * longer imports the sky's module, which imports the face, so the bundler splits the sky's code into chunks of its
   * own; the same code in more files, ADR 0084 §26; 786: the English words of an agent's tool servers, ADR 0032; 788:
   * the kit's one dialog frame with its "Discard changes?" line, and the kit's words in the person's language; 790:
   * the English words of the voice setup's choices, rebuilt with one way per option; 794: with the web's own settings
   * row gone, Notifications no longer shares a chunk with the web push code the shell loads, so the bundler splits that
   * code, the outside chat app's row and its QR code into chunks of their own, some preloaded; 796: the card an agent's
   * question for the person's location or a choice shows in the chat).
   */
  startJs: 796,
  /**
   * The stylesheets index.html loads (119: the widgets' six kinds and their agent's foot, ADR 0135; 120: the dark
   * fields' soft rim, its top highlight and short shadow, shared by every field, search, filter and the composer;
   * 121: what changed in an edited message, read in one flow, ADR 0336, beside a Workspace app's page and its row in the
   * sidebar, ADR 0410).
   */
  startCss: 121,
  /**
   * Any one script of the app, a page's or a library's (not the diagram frame's own files). The biggest is what the
   * app's pages share (238: the notifications of agents' own email, and its addresses shown with no unseen character,
   * ADR 0333; its pages load on their own; 239: a routine that waits for its agent's AI and not for the computer, a few
   * lines on code that already filled 238; 240: a message edited, deleted and brought back, with every version it had, ADR
   * 0336. What only a Workspace app's management, requests and accounts
   * ask the server with is in `packages/client/src/api/workspace-app-*.ts`, which their screens load).
   */
  chunk: 240,
  /**
   * One language's words (loaded with the app, the person's language only; 365: the widgets' six kinds, ADR 0135; 366:
   * an AI account its provider put on hold, a state of its own, and product analytics' note and switch, ADR 0274; 367:
   * the numbers a person names to lead their right hand's weekly card, and the one question asking for them; 368: an
   * agent's week against its usual, its card row and its page's Desempenho, ADR 0177; 370: a code session's overview,
   * its conversations, phones and terminals' caps, and its milestones in the chat, ADR 0215 §15–§19; 375: plugins, their
   * store entries, each one's steps and Settings' group, ADR 0280; 376: paying for a workspace from an outside chat, its
   * plan page and plan-hold lines, ADR 0187 §11; 378: what a code session's agent runs, live, and its conversations'
   * names and closing, ADR 0215 §4 and §16; 380: the card and the receipt of each change the right hand makes in the
   * workspace as the person, about 80 of them, ADR 0137; 381: what "Nunca perguntar" still holds back in a run a
   * webhook or an app's message started, and that refusal's reason; 383: an agent with no internet, its line, receipt,
   * inbox item and the computer's way back to its usual connection, ADR 0237; 385: voice calls, their ring, small
   * window, recap and settings card, ADR 0298; 389: 32 more one-click MCP servers with their asks, and the sign-in
   * through the computer, ADR 0299). The 52 strings for widget looks and actions (ADR 0324) add 678 bytes to the
   * largest compressed dictionary, Russian, bringing it to 390 KiB; 391: a model that reads images on an endpoint,
   * and the tools left for search when an AI caps them, ADR 0146 and 0087, and five strings for allowing a switched-off
   * capability or browser from the chat in one click and an OS permission allowed on the computer, ADR 0303, and a
   * browser named for the computer it runs on, the list's "Other browsers" and each browser's count of agents; 392:
   * the line under a reply that went ahead without asking, its Undo and the way back to cards, ADR 0173 (391.5); 395:
   * an outside meeting's card with every way it can end, the page its guest films and the refusals to join one, ADR
   * 0298; 396: a GIF that is gone, stickers with no agents yet, an account sign-in's refusal that says why, and
   * what an agent does in that meeting and who was there, ADR 0298; 398:
   * people brought into a direct call as its guests, what marks them and what they are refused, and how fast an agent
   * speaks in calls, ADR 0298, and a computer where agents can't run anything, its line, its page's notice and what to
   * do, ADR 0096; 399: a Workspace app's card in the chat with every way its build can end, and why a server has no
   * apps, ADR 0412 and 0402; 400: an app's page, what stands in its place, why a call of it was refused, and the App
   * kit's own words, ADR 0410 and 0416; 402: what a Workspace app's tools do, which of them agents can be given and
   * whether a call asks, with its lines in the audit, ADR 0409; 403: a person's Workspace apps, the sidebar's section,
   * their places and the page that lists them, ADR 0401 §8; 404: who may use a Workspace app and the request on which
   * what it reaches is approved, ADR 0401 §3 and §4; 407: an app's Versions, what changes as one goes live or back and
   * why it didn't, and every reason an app is Paused, its files missing from the storage the last of them, ADR 0403 §6
   * and 0401 §7; 408: an app's own manage page, and what an app notifies people of: its row in the inbox, its mute and
   * whom it may notify beyond its audience, ADR 0401 §5 and 0409 §11; 409: the accounts an app uses, the dialog that
   * connects one and why one needs reconnecting, ADR 0408 §7; 410: signing in at an account's service, how it ended, and
   * the workspace's Sign-in clients, ADR 0408 §6; 413: a Workspace app's webhooks, their
   * page, what waits there for a decision and why a call was turned away, ADR 0406 §10, beside the Google account a
   * person is known by in meetings, ADR 0298; 414: a person's own
   * account for an app, on the card before its page, its strip, their settings and the audit, ADR 0408 §7 and 0409 §8;
   * 418: the agents' own email, its page, settings, notices and a domain's records with each way they can fail, ADR 0333;
   * 420: what a Workspace app does, each execution and its Steps in words, and the list across every app, ADR 0405 §10
   * and §11;
   * 421: what an app's connection, a long read and a file say when they stop; 422: a coding
   * session in the chat, its card, steps, files, review and merge, and naming one with #, ADR 0320, beside an app's
   * schedules, their page and what becomes of a time they missed, ADR 0406 §10; 423: the places of the workspace an app
   * reads, who may come to see a private one, "Apps here" and a file shared with an app, ADR 0409 §6; 424: an app's posts
   * in a channel, whose they are and what asks to make them, ADR 0409 §10; 426: what an app keeps
   * running, how each stands, why each ended and what starts it again, ADR 0407 §10; 427: what apps use, the
   * workspace's two limits for them and what is said as one is met, ADR 0413 §3 and §6; 428: an app's files taken out, all
   * of them or one folder, and the ones it deleted with how each is restored, ADR 0415 §10 and §11,
   * and the connections an app holds open to outside services, with every reason one closes, ADR 0408 §10; 429: what goes
   * and what stays as an app is deleted, and where its sign-ins may stay listed, ADR 0414 §6, and an app that agentes.chat
   * paused itself, who was told, and what of an app was read, in the audit, ADR 0414 §10 and §11; 430: an account an app
   * signs in to by itself, what its code can read, its list by key and what became of one, ADR 0408 §8; 431: the folders
   * of an agent's email, why one is in Spam and the way out, and where a domain's records go, ADR 0333; 433: what a
   * person sees, lent to an app: the card, what it read in their name and how each is taken back, ADR 0409 §7 and §8, beside
   * the questions before a run stops, who sees a new dashboard, and the choices the message box and the Vault gained;
   * 434: the work an app gives an agent, and what an app makes in the Drive, the wiki and the tasks, ADR 0409 §9 and §12;
   * 435: a browser an app drives on a person's computer: who allows it, where it opens, what it did there and why none
   * opened, ADR 0411; 439: a Version's page opened as a test, its switches, what an app has nobody to ask for in one, and
   * what each of its runs did, ADR 0412 §9 and §10, beside an account for each of a company's clients, hundreds of them
   * from one file, and why a row of it or the whole file was refused, ADR 0408 §7; 440: an app taken out as a file and
   * brought in from one, what it declares and why a file was refused, ADR 0403 §11; 442: a public link of a file that was
   * ended and why, ADR 0302, beside what an agent may see of the app it builds, ADR 0412 §11;
   * 443: how wide a conversation gets on a large screen.
   */
  locale: 443,
} as const;

const kib = (bytes: number) => Math.round(bytes / 1024);
const gzip = (file: string) => Bun.gzipSync(readFileSync(file)).byteLength;

export function weigh(dist: string) {
  const html = readFileSync(join(dist, "index.html"), "utf8");
  const scripts = [
    ...html.matchAll(/<(?:script[^>]+src|link[^>]+rel="modulepreload"[^>]+href)="\/(assets\/[^"]+\.js)"/g),
  ];
  const styles = [...html.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="\/(assets\/[^"]+\.css)"/g)];
  const all = readdirSync(join(dist, "assets")).filter((f) => f.endsWith(".js"));
  const sizes = new Map(all.map((f) => [f, gzip(join(dist, "assets", f))]));
  const locale = /^(en|pt-BR|es|fr|de|it|nl|ja|ko|zh-Hans|id|tr|pl|ru)-[\w-]+\.js$/;
  const biggest = (filter: (f: string) => boolean) =>
    [...sizes].filter(([f]) => filter(f)).reduce((a, b) => (b[1] > a[1] ? b : a), ["", 0] as [string, number]);
  return {
    startJs: kib(scripts.reduce((s, m) => s + (sizes.get((m[1] ?? "").slice(7)) ?? 0), 0)),
    startCss: kib(styles.reduce((s, m) => s + gzip(join(dist, m[1] ?? "")), 0)),
    // Mermaid's two files run only in the diagram's sandboxed frame (apps/web/src/lib/mermaid.ts).
    chunk: biggest((f) => !locale.test(f) && !/^mermaid(\.min|-frame)-/.test(f)),
    locale: biggest((f) => locale.test(f)),
  };
}

/**
 * The scripts that import each other in a ring: the first to run finds the others' values missing, and the page breaks.
 * Grouping modules by hand can make one (apps/web/vite-workspace-chunks.ts).
 */
export function rings(dist: string): string[] {
  const js = new Bun.Transpiler({ loader: "js" });
  const imports = new Map(
    readdirSync(join(dist, "assets"))
      .filter((f) => f.endsWith(".js"))
      .map((f) => {
        const found = js.scanImports(readFileSync(join(dist, "assets", f), "utf8"));
        return [f, found.filter((i) => i.kind === "import-statement").map((i) => i.path.replace("./", ""))];
      }),
  );
  return [...imports.keys()].filter((file) => {
    const reached = new Set(imports.get(file));
    for (const f of reached) for (const dep of imports.get(f) ?? []) reached.add(dep);
    return reached.has(file);
  });
}

if (import.meta.main) {
  const dist = process.argv[2] ?? "apps/web/dist";
  const w = weigh(dist);
  const rows: [string, number, number, string][] = [
    ["start JS", w.startJs, BUDGET.startJs, ""],
    ["start CSS", w.startCss, BUDGET.startCss, ""],
    ["biggest chunk", kib(w.chunk[1]), BUDGET.chunk, w.chunk[0]],
    ["biggest locale", kib(w.locale[1]), BUDGET.locale, w.locale[0]],
  ];
  let over = false;
  for (const [name, size, budget, file] of rows) {
    const bad = size > budget;
    over ||= bad;
    console.log(`${bad ? "OVER" : "ok  "} ${name}: ${size} KiB gzip (budget ${budget})${file ? ` ${file}` : ""}`);
  }
  if (over) {
    console.error("The web app's first load is over its budget (scripts/bundle-budget.ts).");
    process.exit(1);
  }
  const ring = rings(dist);
  if (ring.length > 0) {
    console.error(`Scripts that import each other in a ring: ${ring.join(", ")}`);
    process.exit(1);
  }
}
