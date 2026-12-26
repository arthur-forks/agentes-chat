/**
 * The page of a Workspace app as an agent looks at it (ADR 0412 §11), on the agent's own computer: the sealed frame a
 * person has it in, and the same Bridge, with a host that does nothing but answer. The address's ticket is good once and
 * gives this page a key, which stays in its memory: it reads no session, no cookie and no storage.
 * How it stands is said on the document itself, for the computer that takes the picture (`apps/server/runner/browser-look.ts`).
 */
import { APP_PAGE_START_MS } from "@agenteschat/adapters/app-guards";
import type { PageLookState } from "@agenteschat/adapters/page-look";
import { kitText } from "@agenteschat/app-kit-runtime/text";
import type { AppPageAnswer, WorkspaceAppPage } from "@agenteschat/client";
import { PAGE_SANDBOX } from "@agenteschat/client/lib/isolated-page";
import { appRoute } from "@agenteschat/client/lib/workspace-app-address";
import { AppBridge } from "@agenteschat/client/lib/workspace-app-bridge";
import {
  type AppWithPage,
  appPageParts,
  appPageStart,
  appRefusalText,
  standingForPage,
} from "@agenteschat/client/lib/workspace-app-page";
import { loadStrings } from "@agenteschat/i18n/load";
import { appLocale, DEFAULT_LOCALE } from "@agenteschat/i18n/locale";
import i18next from "i18next";

/** With nothing asked for as long, the page has what it shows. */
const QUIET_MS = 700;

interface Opened extends Pick<AppWithPage, "viewer" | "standing"> {
  key: string;
  locale: string | null;
  accent: string | null;
  page: WorkspaceAppPage["page"];
}

const at = new URLSearchParams(location.hash.slice(1));
// Whatever else runs here never finds it in the address.
history.replaceState(null, "", location.pathname);
const theme = at.get("theme") === "dark" ? "dark" : "light";
let route = appRoute(at.get("route")) ?? "/";

const say = (state: PageLookState) => {
  document.documentElement.dataset.look = state;
};

class Refused extends Error {
  constructor(
    readonly status: number,
    readonly seconds: number | undefined,
  ) {
    super(`refused with ${status}`);
  }
}
async function send(what: string, secret: string, asked: object = {}): Promise<unknown> {
  const answer = await fetch(`/api/app-look/${what}`, {
    method: "POST",
    credentials: "omit",
    headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
    body: JSON.stringify(asked),
  });
  const said = await answer.json().catch(() => null);
  if (!answer.ok) throw new Refused(answer.status, Number(said?.error?.params?.seconds) || undefined);
  return said;
}

async function draw() {
  const { key, locale, accent, viewer, standing, page } = (await send("open", at.get("ticket") ?? "")) as Opened;
  const fault = (message: string, stack?: string) =>
    void send("fault", key, { message, ...(stack ? { stack } : {}) }).catch(() => {});
  const broke = async (message: string, stack?: string) => {
    await send("fault", key, { message, ...(stack ? { stack } : {}) }).catch(() => {});
    say("failed");
  };
  if (!page) return broke("This server draws no page of this Version: submit it again to have it built anew.");

  const language = appLocale([locale]) ?? DEFAULT_LOCALE;
  const text = (path: string) =>
    fetch(path, { credentials: "omit" }).then((answer) => {
      if (!answer.ok) throw new Refused(answer.status, undefined);
      return answer.text();
    });
  const [own, english, styles, scripts] = await Promise.all([
    loadStrings[language](),
    loadStrings[DEFAULT_LOCALE](),
    Promise.all(page.kit.styles.map(text)),
    Promise.all(page.kit.scripts.map(text)),
  ]);
  const words = i18next.createInstance();
  const resources = { [DEFAULT_LOCALE]: { translation: english }, [language]: { translation: own } };
  await words.init({ lng: language, fallbackLng: DEFAULT_LOCALE, resources, interpolation: { escapeValue: false } });

  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", PAGE_SANDBOX);
  frame.referrerPolicy = "no-referrer";

  let asking = 0;
  let isReady = false;
  let isOver = false;
  let quiet: ReturnType<typeof setTimeout> | undefined;
  /** Drawn once it is ready and has heard all it asked for, for a moment. */
  const settle = () => {
    clearTimeout(quiet);
    if (isReady && asking === 0 && !isOver) quiet = setTimeout(() => say("drawn"), QUIET_MS);
  };
  const during = async <T>(ask: () => Promise<T>): Promise<T> => {
    asking++;
    settle();
    try {
      return await ask();
    } finally {
      asking--;
      settle();
    }
  };
  const failed = (message: string, stack?: string) => {
    if (isOver) return;
    isOver = true;
    clearTimeout(quiet);
    clearTimeout(late);
    bridge.close();
    frame.remove();
    void broke(message, stack);
  };
  /** What the server says of a file or an id: a wait it asks for, or that there is nothing to say. */
  const value = (what: string, asked: object) =>
    during(async (): Promise<AppPageAnswer> => {
      try {
        return { ok: true, value: ((await send(what, key, asked)) as { value: unknown }).value };
      } catch (error) {
        const wait = !(error instanceof Refused) || error.status === 429 || error.status >= 500;
        const seconds = error instanceof Refused ? error.seconds : undefined;
        return { ok: false, error: { code: wait ? "rate_limited" : "failed", seconds, retryable: wait } };
      }
    });
  const nothing = () => {};
  const looks = { theme, accent } as const;
  const bridge: AppBridge = new AppBridge(
    {
      post: (message) => frame.contentWindow?.postMessage(message, "*"),
      call: (ask) =>
        during(async () => {
          const { watches: _, ...asked } = ask;
          return ((await send("call", key, asked)) as { value: AppPageAnswer }).value;
        }),
      names: (things) => value("names", { things }),
      people: (typed) => value("people", { typed }),
      picture: (ref, width) => value("picture", { ref, width }),
      length: (ref) => value("length", { ref }),
      say: (failure) => appRefusalText(words.t, failure),
      ready: () => {
        clearTimeout(late);
        isReady = true;
        settle();
      },
      go: (to) => moved(to),
      back: (fallback) => moved(fallback),
      report: ({ kind, message, stack }) => (kind === "load" ? failed(message, stack) : fault(message, stack)),
      // Nobody is there to press anything: what a page would have the product open or do stays undone.
      ...{
        dim: nothing,
        copy: nothing,
        connect: nothing,
        review: nothing,
        open: nothing,
        file: nothing,
        sound: nothing,
        rects: nothing,
        marked: nothing,
      },
      pick: async () => null,
      record: async () => null,
    },
    { route, look: looks, inset: 0, standing: standingForPage(standing), level: viewer.level },
    new Set(page.reads),
  );
  const moved = (to: string) => {
    route = to;
    bridge.update({ route, look: looks, inset: 0, standing: standingForPage(standing), level: viewer.level });
    settle();
  };
  const late = setTimeout(
    () => failed(`The page had not started after ${APP_PAGE_START_MS / 1000} seconds.`),
    APP_PAGE_START_MS,
  );

  const start = appPageStart({ page, viewer, standing } as AppWithPage, {
    ...{ language, route, look: looks, inset: 0, text: kitText(own, english) },
  });
  let isLoaded = false;
  frame.addEventListener("load", () => {
    // None of the app's code ran before the first load. A second is a page that went somewhere else.
    if (isLoaded) return failed("The page moved away from its own document and was closed.");
    isLoaded = true;
    frame.contentWindow?.postMessage(appPageParts(page, { styles, scripts }, start), "*");
  });
  window.addEventListener("message", ({ source, data }) => {
    if (source === frame.contentWindow) bridge.hear(data);
  });
  document.documentElement.style.colorScheme = theme;
  frame.src = page.kit.frame;
  document.body.append(frame);
}

draw().catch(() => say("failed"));
