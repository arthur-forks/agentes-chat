/** What the app's places share: its tabs, and the words for a month and for how a client's month stands. */
import { Chip, type ChipProps, NavTabs, type ToolOutput, useLocale, useRoute } from "@agenteschat/app-kit";

export function Tabs() {
  const { route } = useRoute();
  // The app opens at "/", which is the month's place too.
  const months = route === "/" ? "/" : "/months";
  return (
    <NavTabs
      label="Monthly documents"
      items={[
        { to: months, title: "Months" },
        { to: "/clients", title: "Clients" },
      ]}
    />
  );
}

export type State = ToolOutput<"months.open">["state"];
export const STATES: Record<State, { title: string; tone: ChipProps["tone"] }> = {
  hand: { title: "Needs a person", tone: "waiting" },
  mail: { title: "Without a draft", tone: "waiting" },
  collecting: { title: "Collecting", tone: "info" },
  done: { title: "Draft ready", tone: "done" },
  left: { title: "Left out", tone: "neutral" },
};
export const Stands = ({ state }: { state: State }) => (
  <Chip size="sm" tone={STATES[state].tone}>
    {STATES[state].title}
  </Chip>
);

/** "2026-12" as "December 2026", in the viewer's language. */
export function useMonth() {
  const { language } = useLocale();
  const words = new Intl.DateTimeFormat(language, { month: "long", year: "numeric", timeZone: "UTC" });
  return (month: string) => words.format(new Date(`${month}-01T00:00:00Z`));
}

/** The date is over at midnight: a second before it is the day itself. */
export const lastDay = (due: string) => new Date(due).getTime() - 1000;
