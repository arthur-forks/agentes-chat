/** What the brain's three places share. */
import { List, ListRow, NavTabs, open, Stack, type ToolOutput } from "@agenteschat/app-kit";

export const Tabs = () => (
  <NavTabs
    label="The brain"
    items={[
      { to: "/notes", title: "Notes" },
      { to: "/questions", title: "Questions" },
      { to: "/places", title: "What it reads" },
    ]}
  />
);

const STYLES = ".brain-text { white-space: pre-wrap; overflow-wrap: anywhere; max-width: 70ch; }";
/** Words that a person or an agent wrote, as they are. */
export const Words = ({ children }: { children: string }) => (
  <>
    <style>{STYLES}</style>
    <p className="brain-text" dir="auto">
      {children}
    </p>
  </>
);

/** A row says what it is about. The whole of it is one press away. */
export const begins = (text: string, chars = 160) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > chars ? `${line.slice(0, chars).trimEnd()}…` : line;
};

const openIt = ({ message, page, file }: Pick<Source, "message" | "page" | "file">) => {
  if (message) open("message", message);
  else if (page) open("wiki", page);
  else if (file) open("file", file);
};
type Source = ToolOutput<"questions.read">["sources"][number];
export function Sources({ label, sources }: { label: string; sources: Source[] }) {
  return (
    <List label={label}>
      {sources.map(({ place, title, text, note, message, page, file }) => (
        <ListRow
          key={note ?? message ?? page ?? file}
          title={title}
          meta={
            <Stack gap={1}>
              <span>{note ? `Note, ${place}` : place}</span>
              <span dir="auto">{begins(text)}</span>
            </Stack>
          }
          to={note ? `/notes/${note}` : undefined}
          onPress={note ? undefined : () => openIt({ message, page, file })}
        />
      ))}
    </List>
  );
}
