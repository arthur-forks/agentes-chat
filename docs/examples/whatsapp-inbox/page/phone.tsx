import {
  Alert,
  BackRow,
  Button,
  Card,
  Confirm,
  Field,
  Form,
  Icon,
  Markdown,
  Page,
  Row,
  Skeleton,
  Spinner,
  Stack,
  TextInput,
  type ToolOutput,
  useCall,
  useLocale,
  useViewer,
  useWatch,
  WatchView,
} from "@agenteschat/app-kit";
import { type ReactNode, useState } from "react";
import { sentence } from "./names";

type Phone = NonNullable<ToolOutput<"setup.state">["phone"]>;

export const called = ({ number, name }: Pick<Phone, "number" | "name">) =>
  name ? `${name}, +${number}` : `+${number}`;

const TYPE_IT = `
1. On the phone, open WhatsApp and its **Linked devices**. On an iPhone they are under **Settings**, on Android under the three dots.
2. Press **Link a device**, and then **Link with phone number instead**.
3. Type the code.
`;

/** The kit has no part for a code that is read from one screen and typed on another. */
const STYLES = `
.wa-code { font-family: var(--font-mono); font-size: var(--text-h1); font-weight: 600; overflow-wrap: anywhere; }
`;

/** Said wherever somebody chooses this way, and before they do. */
export const Unofficial = () => (
  <Alert tone="warn" title="This way is unofficial">
    WhatsApp doesn't offer it to other programs, and may block a number that uses it, for good. Use a number that you
    could do without. It may also stop working for a while whenever WhatsApp changes something.
  </Alert>
);

export function PhonePlace() {
  const setup = useWatch("setup.state", {});
  return (
    <Page title="Pair a phone" lead={<BackRow to="/setup" title="Connect a number" />}>
      <style>{STYLES}</style>
      <WatchView watch={setup} skeleton={<Skeleton kind="cards" count={1} />}>
        {({ phone }) => <Now phone={phone} />}
      </WatchView>
    </Page>
  );
}

function Now({ phone }: { phone: Phone | null }) {
  const mayChange = useViewer().level === "edit";
  if (phone?.state === "paired") return <Paired phone={phone} mayChange={mayChange} />;
  if (phone?.state === "leaving") return <Leaving phone={phone} mayChange={mayChange} />;
  if (phone?.state === "asked") return <Asked phone={phone} mayChange={mayChange} />;
  return (
    <Stack>
      {phone?.problem && (
        <Alert tone="danger" title={`${called(phone)} isn't paired`}>
          {sentence(phone.problem)}
        </Alert>
      )}
      <Unofficial />
      {mayChange ? <Ask was={phone?.number} /> : <Alert>Only someone who may change this app can pair a phone.</Alert>}
    </Stack>
  );
}

function Ask({ was }: { was?: string }) {
  const pair = useCall("phone.pair");
  const [number, setNumber] = useState(was ? `+${was}` : "");
  return (
    <Card title="The phone's number">
      <Form
        submit="Get a code"
        call={pair}
        disabled={number.trim() === ""}
        onSubmit={() => void pair.run({ number }).catch(() => {})}
      >
        <Field label="Number" hint="With its country's code. Have the phone at hand." example="+44 7700 900123">
          <TextInput value={number} maxLength={40} onChange={setNumber} />
        </Field>
      </Form>
    </Card>
  );
}

function Asked({ phone, mayChange }: { phone: Phone; mayChange: boolean }) {
  const { time } = useLocale();
  return (
    <Stack>
      {phone.downSince && <Away since={phone.downSince} />}
      <Card title={`Pairing ${called(phone)}`}>
        <Stack gap={3}>
          {phone.code ? (
            <>
              <span className="wa-code">{`${phone.code.slice(0, 4)}-${phone.code.slice(4)}`}</span>
              <Markdown text={TYPE_IT} />
              {phone.codeUntil && <span>{`WhatsApp takes this code until ${time(phone.codeUntil)}.`}</span>}
            </>
          ) : (
            <Waits>{mayChange ? "Asking WhatsApp for a code" : "Somebody is pairing it now"}</Waits>
          )}
          {mayChange && <Disconnect title="Cancel" />}
        </Stack>
      </Card>
    </Stack>
  );
}

function Paired({ phone, mayChange }: { phone: Phone; mayChange: boolean }) {
  const { left, lost } = phone.history;
  return (
    <Stack>
      {phone.downSince && <Away since={phone.downSince} />}
      <Card title={called(phone)} icon="phone">
        <Stack gap={3}>
          <Done>Paired. What people write to it shows in the inbox.</Done>
          {left > 0 && <Waits>Conversations from before are still coming in</Waits>}
          {lost > 0 && (
            <Alert tone="warn">
              A part of the conversations from before couldn't be fetched from WhatsApp. It is still on the phone.
            </Alert>
          )}
          {mayChange && (
            <Disconnect title="Disconnect" asks={`Disconnect ${called(phone)}?`}>
              This inbox goes off the phone's linked devices, and nobody can answer by it until it is paired again. The
              conversations stay here.
            </Disconnect>
          )}
        </Stack>
      </Card>
    </Stack>
  );
}

function Leaving({ phone, mayChange }: { phone: Phone; mayChange: boolean }) {
  const forget = useCall("phone.forget");
  return (
    <Card title={called(phone)} icon="phone">
      <Stack gap={3}>
        <Waits>Taking this inbox off the phone's linked devices</Waits>
        <Markdown text="If this doesn't end, open **Linked devices** in WhatsApp on the phone, remove **Team inbox** there, and then press the button here." />
        {forget.error && <Alert tone="danger">{forget.error.message}</Alert>}
        {mayChange && (
          <Row>
            <Button call={forget} onPress={() => void forget.run({}).catch(() => {})}>
              I removed it on the phone
            </Button>
          </Row>
        )}
      </Stack>
    </Card>
  );
}

/** `asks`: what it asks first. Left out, it is done at once. */
function Disconnect({ title, asks, children }: { title: string; asks?: string; children?: ReactNode }) {
  const unpair = useCall("phone.unpair");
  const [isAsking, setAsking] = useState(false);
  const go = () => {
    setAsking(false);
    void unpair.run({}).catch(() => {});
  };
  return (
    <>
      {unpair.error && <Alert tone="danger">{unpair.error.message}</Alert>}
      <Row>
        <Button call={unpair} onPress={asks ? () => setAsking(true) : go}>
          {title}
        </Button>
      </Row>
      {asks && (
        <Confirm open={isAsking} onClose={() => setAsking(false)} title={asks} action={title} onPress={go}>
          {children}
        </Confirm>
      )}
    </>
  );
}

export const Done = ({ children }: { children: string }) => (
  <Row gap={1} wrap={false}>
    <Icon name="check" tone="ok" />
    <span>{children}</span>
  </Row>
);

const Waits = ({ children }: { children: string }) => (
  <Row gap={2} wrap={false}>
    <Spinner />
    <span>{children}</span>
  </Row>
);

/** While its connection is away. */
export function Away({ since }: { since: string }) {
  const { date, time } = useLocale();
  return (
    <Alert tone="warn" title="WhatsApp can't be reached">
      {`The phone's connection has been away since ${date(since)}, ${time(since)}. It is tried again by itself. What people write meanwhile comes in once it is back, and answers go out then. If it lasts, look at it on this app's Manage page, under Activity.`}
    </Alert>
  );
}
