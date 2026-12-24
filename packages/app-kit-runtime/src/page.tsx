/** What stands around a page: the host's news as React state, the kit's words, the direction and the look. */
import type { Refusal } from "@agenteschat/app-kit";
import { accentPalette } from "@agenteschat/tokens/accent";
import { ACCENT_ATTR, KitWords, type KitWordsValue, switchTheme } from "@agenteschat/ui";
import { Direction } from "radix-ui";
import {
  Component,
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { type HostEvent, type Look, type PageHost, reportOf, type SoundNow, type Standing, type Viewer } from "./host";
import { Crashed, Notices } from "./notices";
import { apart, type Say, sayIn } from "./text";
import { Watches } from "./watches";

interface Live {
  route: string;
  look: Look;
  standing: Standing;
  viewer: Viewer;
  inset: number;
  /** None until the page asked for one. */
  sound?: SoundNow;
}

/** What the host said last, and what is open over the page. */
export class PageState {
  readonly watches: Watches;
  readonly say: Say;
  readonly dir: "ltr" | "rtl";
  live: Live;
  /** What a call was refused for and the kit says by itself, the last one alone. */
  refusal: Refusal | null = null;
  private readonly hearing = new Set<() => void>();
  private readonly over: (() => void)[] = [];

  constructor(readonly host: PageHost) {
    const { language, appLanguage, text, route, look, standing, viewer, inset } = host.start;
    this.watches = new Watches(host);
    this.dir = directionOf(appLanguage);
    const say = sayIn(language, text);
    this.say = this.dir === directionOf(language) ? say : apart(say);
    this.live = { route, look, standing, viewer, inset };
  }

  subscribe = (onChange: () => void) => {
    this.hearing.add(onChange);
    return () => void this.hearing.delete(onChange);
  };

  hear = (event: HostEvent) => {
    if (event.type === "undim") {
      for (const close of [...this.over].reverse()) close();
      return;
    }
    const { type: _, ...news } = event;
    this.live = { ...this.live, ...news };
    this.tell();
  };

  /** Says a refusal at the page's foot, or takes back the one there. */
  tellRefusal = (refusal: Refusal | null) => {
    this.refusal = refusal;
    this.tell();
  };

  private tell() {
    for (const hear of [...this.hearing]) hear();
  }

  /** Something opened over the page: the window dims with the first and clears with the last. */
  opened(close: () => void): () => void {
    this.over.push(close);
    if (this.over.length === 1) this.host.dim(true);
    return () => {
      this.over.splice(this.over.indexOf(close), 1);
      if (this.over.length === 0) this.host.dim(false);
    };
  }
}

const RTL_SCRIPTS = new Set(["Adlm", "Arab", "Hebr", "Mand", "Nkoo", "Rohg", "Samr", "Syrc", "Thaa"]);

/** The direction a language is written in. */
export function directionOf(language: string): "ltr" | "rtl" {
  try {
    return RTL_SCRIPTS.has(new Intl.Locale(language).maximize().script ?? "") ? "rtl" : "ltr";
  } catch {
    return "ltr";
  }
}

const PageContext = createContext<PageState | null>(null);

export function usePage(): PageState {
  const page = useContext(PageContext);
  if (!page) throw new Error("The App kit's parts and hooks work inside an app's page.");
  return page;
}

/** One of the things the host tells, as it is now. */
export function useLive<K extends keyof Live>(what: K): Live[K] {
  const page = usePage();
  return useSyncExternalStore(page.subscribe, () => page.live[what]);
}

export const useSay = () => usePage().say;

let onScreen: PageHost | null = null;

/** The host behind `open`, `copy` and `connect`, which are plain functions: a frame holds one page. */
export function hostOnScreen(): PageHost {
  if (!onScreen) throw new Error("The App kit's functions work once the page is on screen.");
  return onScreen;
}

/** Puts the look on `<html>`, where the tokens read it. */
function wear(root: HTMLElement, { theme, accent }: Look) {
  switchTheme(theme, root);
  if (accent === null) root.removeAttribute(ACCENT_ATTR);
  else root.setAttribute(ACCENT_ATTR, accent);
  const own = accent === null ? null : accentPalette(accent)[theme];
  const tokens = {
    "--agent": own?.agent,
    "--agent2": own?.agent2,
    "--agent-soft": own?.agentSoft,
    "--on-agent": own?.onAgent,
  };
  for (const [token, value] of Object.entries(tokens)) {
    if (value) root.style.setProperty(token, value);
    else root.style.removeProperty(token);
  }
}

/** The look, the direction and the foot's inset, on the document while the page is on it. */
function Dress({ page }: { page: PageState }) {
  const look = useLive("look");
  const inset = useLive("inset");
  useLayoutEffect(() => {
    const root = document.documentElement;
    const was = { lang: root.lang, dir: root.dir };
    root.lang = page.host.start.appLanguage;
    root.dir = page.dir;
    return () => {
      root.lang = was.lang;
      root.dir = was.dir;
    };
  }, [page]);
  useLayoutEffect(() => {
    const root = document.documentElement;
    const theme = root.dataset.theme === "dark" ? "dark" : "light";
    wear(root, look);
    return () => wear(root, { theme, accent: null });
  }, [look]);
  useLayoutEffect(() => {
    document.documentElement.style.setProperty("--app-inset", `${inset}px`);
    return () => void document.documentElement.style.removeProperty("--app-inset");
  }, [inset]);
  return null;
}

/** What the product's own kit says by itself (`KitWords`), in the same words. */
const productWords = (say: Say): KitWordsValue => ({
  close: say("close"),
  more: say("more"),
  discardChanges: say("discardChanges"),
  discard: say("discard"),
  keepEditing: say("keepEditing"),
  about: (label) => say("about", { label }),
  noMatch: (q) => say("noMatch", { q }),
  table: {
    sortBy: say("sortBy"),
    order: say("order"),
    ascending: say("ascending"),
    descending: say("descending"),
    inside: (count) => say("inside", { count }),
    more: say("showMore"),
    pick: (name) => say("pick", { name }),
    pickAll: say("pickAll"),
    picked: (count) => say("picked", { count }),
    clear: say("clearPicked"),
  },
});

/** What a page whose code threw leaves: the host is told, and the person can draw it again. */
class Guard extends Component<{ page: PageState; children: ReactNode }> {
  override state = { broke: false };
  static getDerivedStateFromError() {
    return { broke: true };
  }
  override componentDidCatch(error: unknown) {
    this.props.page.host.report(reportOf(error), "draw");
  }
  override render() {
    return this.state.broke ? <Crashed again={() => this.setState({ broke: false })} /> : this.props.children;
  }
}

/** A page with its host around it. */
export function KitPage({ host, children }: { host: PageHost; children: ReactNode }) {
  const [page] = useState(() => new PageState(host));
  // While drawing, not after: a page may call `open` from its first effect.
  onScreen = host;
  useEffect(() => host.hear(page.hear), [host, page]);
  const words = useMemo(() => productWords(page.say), [page]);
  return (
    <PageContext.Provider value={page}>
      <Direction.Provider dir={page.dir}>
        <KitWords value={words}>
          <Dress page={page} />
          <Guard page={page}>{children}</Guard>
          <Notices />
        </KitWords>
      </Direction.Provider>
    </PageContext.Provider>
  );
}
