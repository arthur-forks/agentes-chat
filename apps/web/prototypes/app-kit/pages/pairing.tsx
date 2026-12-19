// PROTOTYPE, throwaway. The page where an app pairs an account it holds itself: a WhatsApp number linked by a code the
// app's own Listener wrote to its database. The page knows nothing of a test: it watches a read and shows what it says.
import {
  Alert,
  Button,
  Card,
  Chip,
  Confirm,
  Page,
  Row,
  Spinner,
  Stack,
  useCall,
  useWatch,
  Watch,
} from "@agenteschat/app-kit";
import { useState } from "react";

type Pairing = {
  state: "starting" | "code" | "linked";
  code?: string;
  seconds?: number;
  number?: string;
  since?: string;
};

const CSS = `
.pr-code{margin:0;font-family:ui-monospace,"JetBrains Mono",monospace;font-size:32px;line-height:40px;font-weight:650;letter-spacing:.12em;overflow-wrap:anywhere}
.pr-steps{margin:0;padding-inline-start:var(--space-6);display:flex;flex-direction:column;gap:var(--space-1);color:var(--ink-muted)}
.pr-quiet{margin:0;color:var(--ink-muted);font-size:var(--text-sm)}
.pr-fact{margin:0;font-weight:600;font-size:var(--text-lg);overflow-wrap:anywhere}
.pr-col{max-width:560px}
`;

export default function PairingPage() {
  const pairing = useWatch<Pairing>("pairing");
  const fresh = useCall("newCode");
  const unlink = useCall("unlink");
  const [asking, setAsking] = useState(false);
  return (
    <Page title="WhatsApp number" meta="The number this inbox answers from">
      <style>{CSS}</style>
      <div className="pr-col">
        <Watch watch={pairing} rows={4}>
          {(p) =>
            p.state === "linked" ? (
              <Card>
                <Stack gap={3}>
                  <Row gap={2}>
                    <Chip tone="done" icon="check">
                      Linked
                    </Chip>
                    <span className="pr-quiet">{p.since}</span>
                  </Row>
                  <p className="pr-fact" dir="ltr">
                    {p.number}
                  </p>
                  <p className="pr-quiet">
                    Messages to this number show in the inbox. On the phone it is listed under Linked devices as "Clinic
                    inbox".
                  </p>
                  <Row>
                    <Button kind="danger" small refused={unlink.refused} onPress={() => setAsking(true)}>
                      Unlink
                    </Button>
                  </Row>
                </Stack>
              </Card>
            ) : p.state === "code" ? (
              <Card>
                <Stack gap={4}>
                  <Stack gap={1}>
                    <p className="pr-quiet">Type this code on the phone</p>
                    <p className="pr-code" dir="ltr">
                      {p.code}
                    </p>
                    <p className="pr-quiet">A new code comes in {p.seconds} seconds.</p>
                  </Stack>
                  <ol className="pr-steps">
                    <li>Open WhatsApp on the phone that has the number.</li>
                    <li>Settings, Linked devices, Link a device.</li>
                    <li>Choose "Link with phone number instead" and type the code.</li>
                  </ol>
                  <Row>
                    <Button
                      small
                      busy={fresh.pending}
                      refused={fresh.refused}
                      onPress={() => fresh.run({}).catch(() => {})}
                    >
                      New code
                    </Button>
                  </Row>
                  {fresh.error && <Alert tone="danger">{fresh.error.message}</Alert>}
                </Stack>
              </Card>
            ) : (
              <Card>
                <Row gap={2}>
                  <Spinner />
                  <span>Waiting for a code from WhatsApp</span>
                </Row>
              </Card>
            )
          }
        </Watch>
      </div>
      <Confirm
        open={asking}
        onClose={() => setAsking(false)}
        title="Unlink this number?"
        line="The inbox stops receiving its messages until a number is linked again."
        yes="Unlink"
        danger
        busy={unlink.pending}
        onYes={() =>
          unlink.run({}).then(
            () => setAsking(false),
            () => setAsking(false),
          )
        }
      />
    </Page>
  );
}
