import {
  Alert,
  Button,
  Card,
  Page,
  Skeleton,
  Stack,
  type ToolOutput,
  useCall,
  useLocale,
  useViewer,
  useWatch,
  WatchView,
} from "@agenteschat/app-kit";
import { Tabs } from "./parts";

type Place = ToolOutput<"notes.places">["places"][number];
const SHUT: Record<Exclude<Place["stands"], "open">, string> = {
  not_theirs: "You can't read this channel, so you see none of its notes.",
  private: "This channel turned private. Its notes show again once a member of it lets the app read there.",
  gone: "This channel is archived or deleted, and what the brain kept of it is gone.",
  taken_back: "Nobody lets the app read this channel now.",
};

export function PlacesPlace() {
  const { level } = useViewer();
  const places = useWatch("notes.places", {});
  const write = useCall("notes.writeNow");
  const isWaiting = places.data?.places.some(({ waiting }) => waiting);
  return (
    <Page
      title="Second brain"
      actions={
        level === "edit" && (
          <Button call={write} disabled={!isWaiting} onPress={() => void write.run({}).catch(() => {})}>
            Write the notes now
          </Button>
        )
      }
    >
      <Tabs />
      {write.error && <Alert tone="danger">{write.error.message}</Alert>}
      <WatchView watch={places} isEmpty={() => false} skeleton={<Skeleton kind="cards" count={2} />}>
        {({ places }) => (
          <Stack gap={3}>
            {places.map((its) => (
              <Channel key={its.place} its={its} />
            ))}
            <p>Answers may also come from the files and the wiki pages it was given. It writes no notes of those.</p>
          </Stack>
        )}
      </WatchView>
    </Page>
  );
}

function Channel({ its: { place, stands, waiting, night } }: { its: Place }) {
  const { when, number } = useLocale();
  if (stands !== "open")
    return (
      <Card title={place} icon="channel">
        {SHUT[stands]}
      </Card>
    );
  return (
    <Card title={place} icon="channel">
      <Stack gap={2}>
        <span>
          {waiting === 1 ? "1 message waits for the night." : `${number(waiting ?? 0)} messages wait for the night.`}
        </span>
        {night && (
          <span>{`Last written ${when(night.at)}: ${night.notes === 1 ? "1 note" : `${number(night.notes)} notes`}.`}</span>
        )}
        {night?.problem && (
          <Alert tone="warn">{`${night.problem} What wasn't written up waits for the next night.`}</Alert>
        )}
      </Stack>
    </Card>
  );
}
