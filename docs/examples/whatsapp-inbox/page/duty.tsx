/** Who is on duty: who is notified of each conversation that waits, until somebody answers it. */
import {
  Alert,
  Button,
  Hint,
  Row,
  Skeleton,
  Stack,
  type ToolOutput,
  useCall,
  useViewer,
  useWatch,
  WatchView,
} from "@agenteschat/app-kit";

export function Duty() {
  const watch = useWatch("duty.who", {});
  return (
    <WatchView watch={watch} size="line" isEmpty={() => false} skeleton={<Skeleton count={1} />}>
      {({ people }) => <OnDuty people={people} />}
    </WatchView>
  );
}

/** The most who are named beside the button. The rest are behind the ⓘ. */
const NAMED = 3;

function OnDuty({ people }: ToolOutput<"duty.who">) {
  const viewer = useViewer();
  const set = useCall("duty.set");
  const isOn = people.some(({ id }) => id === viewer.id);
  const names = [...(isOn ? ["you"] : []), ...people.filter(({ id }) => id !== viewer.id).map(({ name }) => name)];
  const more = names.length - NAMED;
  const named = more > 0 ? `${names.slice(0, NAMED).join(", ")} and ${more} more` : names.join(", ");
  return (
    <Stack gap={2}>
      <Row justify="between">
        <span>
          {names.length > 0 ? `On duty: ${named}` : "Nobody is on duty"}{" "}
          <Hint label="Being on duty">
            {`Whoever is on duty is notified of each conversation that waits, until somebody answers it.${more > 0 ? ` On duty: ${names.join(", ")}.` : ""}`}
          </Hint>
        </span>
        <Button size="sm" call={set} onPress={() => void set.run({ on: !isOn }).catch(() => {})}>
          {isOn ? "End my duty" : "Go on duty"}
        </Button>
      </Row>
      {set.error && <Alert tone="danger">{set.error.message}</Alert>}
    </Stack>
  );
}
