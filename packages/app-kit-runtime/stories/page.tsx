/** What stands around the App kit's stories: a page of a made-up app, with a host that answers from memory. */
import "./kit.css";
import { loadStrings } from "@agenteschat/i18n/load";
import { appLocale } from "@agenteschat/i18n/locale";
import type { Decorator, Loader } from "@storybook/react-vite";
import { type ReactNode, useEffect, useState } from "react";
import { KitPage } from "../src/page";
import { type KitText, kitText } from "../src/text";
import { type FakeStart, fakeHost } from "../testing";

/** A workspace's own colour (ADR 0193), for the stories that show one. */
export const ACCENT = "#0f766e";

/** A story's own host: `parameters: { app: { appLanguage: "ar" } }`. */
export interface AppParameters extends Omit<FakeStart, "look" | "text"> {
  accent?: string;
}

function Framed({ app, start, children }: { app: AppParameters; start: FakeStart; children: ReactNode }) {
  const [host] = useState(() => {
    const { accent: _, ...own } = app;
    return fakeHost({ ...start, ...own });
  });
  // The layout check turns `<html>` dark without a new story: the host says the new look, as the product's does.
  const accent = start.look?.accent ?? null;
  useEffect(() => {
    const root = document.documentElement;
    const now = (): "dark" | "light" => (root.dataset.theme === "dark" ? "dark" : "light");
    let theme = now();
    const seen = new MutationObserver(() => {
      if (theme === now()) return;
      theme = now();
      host.say({ type: "look", look: { theme, accent } });
    });
    seen.observe(root, { attributeFilter: ["data-theme"] });
    return () => seen.disconnect();
  }, [host, accent]);
  return <KitPage host={host}>{children}</KitPage>;
}

const inPage: Decorator = (Story, { globals, parameters, loaded }) => {
  const app: AppParameters = parameters.app ?? {};
  const theme = globals.theme === "dark" ? "dark" : "light";
  return (
    <Framed
      key={`${theme} ${globals.locale}`}
      app={app}
      start={{
        language: globals.locale,
        look: { theme, accent: app.accent ?? null },
        text: (loaded as { words: KitText }).words,
      }}
    >
      <Story />
    </Framed>
  );
};

/** The kit's own words, in the viewer's language. The app's stay in its own. */
const words: Loader = async ({ globals }) => {
  const en = await loadStrings.en();
  return { words: kitText(await loadStrings[appLocale([globals.locale], true) ?? "en"](), en) };
};

/** What every one of these files spreads into its meta. */
export const inApp = { decorators: [inPage], loaders: [words] };
/** A page fills the frame it is in. */
export const wholePage = { layout: "fullscreen" };
export const accented = { app: { accent: ACCENT } satisfies AppParameters };
/** An app written in Arabic. The kit's own words stay in the viewer's language, which is never one of those yet. */
export const rightToLeft = { app: { accent: ACCENT, appLanguage: "ar" } satisfies AppParameters };
