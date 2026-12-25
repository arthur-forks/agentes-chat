import {
  Alert,
  BackRow,
  Button,
  Card,
  connect,
  Icon,
  Markdown,
  Page,
  Row,
  Skeleton,
  Stack,
  type ToolOutput,
  useCall,
  useRoute,
  useViewer,
  useWatch,
  WatchView,
} from "@agenteschat/app-kit";
import type { ReactNode } from "react";
import { called, PhonePlace, Unofficial } from "./phone";

const APP = `
1. Sign in at https://developers.facebook.com/apps with a Facebook account that may manage your business, and press **Create app**.
2. As the use case choose **Connect with customers through WhatsApp**. Then choose your business portfolio, or let Meta make one.
3. Open the use case and its page **API Setup**. Keep this browser tab: the steps below come back to it.

Meta gives the app a test number at once. You can follow every step with it first: it writes only to the up to five phones you add on **API Setup**, under **To**. With the test number, skip step 2.
`;
const NUMBER = `
1. On **API Setup** press **Add phone number**, fill in the name people will see and the number, and type the code Meta sends to it.
2. Add a payment method at https://business.facebook.com/latest/billing_hub/payment_methods. Meta charges for answers beyond a free amount each month, and without a payment method it stops delivering them.

**A number that is used in the WhatsApp or WhatsApp Business app** has to leave it first: delete the account in that app, under **Settings › Account**. Its conversations are lost, so export what you need before.
`;
const TOKEN = `
The token that **API Setup** shows ends within a day. This one lasts:

1. Open https://business.facebook.com/settings, then **Users › System users**, press **Add** and name it, for example "Inbox".
2. Press **Assign assets**. Choose the app of step 1 with **Manage app**, and your WhatsApp account with full control.
3. Press **Generate token**. Choose the app, let it never expire, and tick \`business_management\`, \`whatsapp_business_management\` and \`whatsapp_business_messaging\`.
4. Copy the token and keep this tab open until step 4 is done: Meta shows it once.
`;
const ACCOUNTS = `
**Connect Meta's app** and fill in:

- **App secret**: in Meta's app, **App settings › Basic**, beside **App secret**, press **Show**.
- **Verify token**: make up a long word. You type the same one at Meta in step 5.

**Connect the number** and fill in:

- **Phone number ID** and **WhatsApp Business Account ID**: both are on **API Setup**, under the number. Neither is the phone number itself.
- **Access token**: the one of step 3.
- **Six-digit PIN**: the number's PIN for two-step verification. If it has none, choose six digits. Keep them: Meta asks for them when the number moves.
`;
const WEBHOOK = `
1. Here, open this app's **Manage** page and its tab **Reach**. Under the webhooks press **whatsapp**, then **Show the address**, and copy it.
2. In Meta's app, open the WhatsApp use case and its page **Configuration**. Paste the address in **Callback URL** and your verify token in **Verify token**, and press **Verify and save**. If Meta can't validate it, the two verify tokens differ or step 4 isn't done.
3. On the same page, under the webhook fields, find **messages** and press **Subscribe**. No other field is needed.
4. Publish the app, in the menu on Meta's left. Until then Meta may send this app nothing but its own tests.
`;
const ON = `
This registers the number with Meta where it isn't registered yet, and has the messages of your WhatsApp account sent here. Nothing is sent to anyone. Do it again whenever you connect another number.
`;
const HELLO = `
From a phone, write something to the number on WhatsApp. It shows in the inbox within a few seconds. Answer it there and watch it become **Delivered** and **Read**.

If nothing comes, open **Manage › Reach › whatsapp** again and look at its calls:

- **No calls at all**: go through step 5 again, **Subscribe** and publishing above all.
- **The signature is missing or wrong**: the app secret of step 4 is another app's, or was typed wrong. Connect Meta's app again.
- **Halted**: the call came and this app couldn't handle it. The page says why.

The **Test** button on Meta's page writes of a number that isn't yours. This app leaves those out.
`;
const LIMITS = `
- WhatsApp lets a business write freely for **24 hours after the person last wrote**. After that only templates that Meta approved may go out, and this inbox can't send them. So it can't write to somebody first either.
- WhatsApp takes pictures of up to 5 MB, and videos and recordings of up to 16 MB. A larger one, or one of another kind, goes out as a file, up to 100 MB.
- A recording made on an iPhone, and in some browsers, arrives as a sound to play and not as a voice message.
- A place or a contact that comes in shows as a line that says what it was.
- What was said before the number was set up isn't here, nor are groups.
- It calls version 27.0 of Meta's WhatsApp Cloud API.
`;
const BY_META = `
WhatsApp's own way for a business: supported by Meta, and made to stay on.

- It needs a business account at Meta, and about half an hour on Meta's pages.
- The number is this inbox's alone. It can't be used in the WhatsApp or WhatsApp Business app at the same time.
- An answer can go out for 24 hours after the person last wrote, and no later.
- Meta charges for answers beyond a free amount each month.
- What was said before isn't here.
`;
const NEITHER = `
- Neither shows groups or channels, and neither takes calls.
- From this inbox nobody can write first to somebody who never wrote.
- A place or a contact that comes in shows as a line that says what it was.
`;
const BY_PHONE = `
The inbox becomes one more linked device of a phone, as WhatsApp on a computer is.

- It needs no account at Meta: a code typed on the phone is all.
- The number stays in the app on the phone, and people can go on answering there too.
- An answer can go out at any time, and nothing is charged.
- Conversations from before come along, as far back as the phone hands them over.
- The phone has to be used at least every 14 days, or WhatsApp signs its linked devices out.
`;

type Setup = ToolOutput<"setup.state">;

export function SetupPlace() {
  const { route } = useRoute();
  if (route.startsWith("/setup/meta")) return <MetaPlace />;
  if (route.startsWith("/setup/phone")) return <PhonePlace />;
  return <Ways />;
}

/** The two ways a number connects, on one page: what one of them can't do is what people choose by. */
function Ways() {
  const setup = useWatch("setup.state", {});
  const { go } = useRoute();
  return (
    <Page
      title="Connect a number"
      meta="Two ways lead to the same inbox. Both can be on at once, with a number each."
      lead={<BackRow to="/" title="Conversations" />}
    >
      <WatchView watch={setup} skeleton={<Skeleton kind="cards" count={2} />}>
        {({ on, name, number, phone }) => (
          <Stack>
            <Card
              title="Meta's API"
              icon="shield"
              actions={
                <Button variant={on || phone ? "quiet" : "main"} onPress={() => go("/setup/meta")}>
                  {on ? "See its setup" : "Set it up"}
                </Button>
              }
            >
              <Stack gap={3}>
                {on && <Stands>{`On: ${name}, ${number}`}</Stands>}
                <Markdown text={BY_META} />
              </Stack>
            </Card>
            <Card
              title="A code typed on the phone"
              icon="phone"
              actions={<Button onPress={() => go("/setup/phone")}>{phone ? "See the phone" : "Pair a phone"}</Button>}
            >
              <Stack gap={3}>
                {phone?.state === "paired" && <Stands>{`Paired: ${called(phone)}`}</Stands>}
                <Unofficial />
                <Markdown text={BY_PHONE} />
              </Stack>
            </Card>
            <Card title="Neither of them" icon="info">
              <Markdown text={NEITHER} />
            </Card>
          </Stack>
        )}
      </WatchView>
    </Page>
  );
}

function MetaPlace() {
  const setup = useWatch("setup.state", {});
  return (
    <Page
      title="Set up Meta's API"
      meta="Most of it happens on Meta's pages, whose words may differ a little from these."
      lead={<BackRow to="/setup" title="Connect a number" />}
    >
      <WatchView watch={setup} skeleton={<Skeleton kind="cards" />}>
        {(state) => <Steps setup={state} />}
      </WatchView>
    </Page>
  );
}

function Steps({ setup }: { setup: Setup }) {
  const { level } = useViewer();
  const mayChange = level === "edit";
  const { meta_app: app, number } = setup.accounts;
  return (
    <Stack>
      {!mayChange && <Alert>Only someone who may change this app can set up its number.</Alert>}
      <Step n={1} title="Create an app at Meta" text={APP} />
      <Step n={2} title="Add your number" text={NUMBER} />
      <Step n={3} title="Make a token that lasts" text={TOKEN} />
      <Step
        n={4}
        title="Connect both here"
        text={ACCOUNTS}
        stands={app === "connected" && number === "connected" ? "Both are connected" : null}
      >
        {number === "broken" && (
          <Alert tone="warn">
            Meta no longer takes the token. Make another one as in step 3 and connect the number again.
          </Alert>
        )}
        {mayChange && (
          <Row>
            <Button variant={app === "connected" ? "quiet" : "main"} icon="plug" onPress={() => connect("meta_app")}>
              {app === "missing" ? "Connect Meta's app" : "Connect Meta's app again"}
            </Button>
            <Button variant={number === "connected" ? "quiet" : "main"} icon="plug" onPress={() => connect("number")}>
              {number === "missing" ? "Connect the number" : "Connect the number again"}
            </Button>
          </Row>
        )}
      </Step>
      <Step n={5} title="Have Meta call this app" text={WEBHOOK} />
      <Step n={6} title="Turn the number on" text={ON} stands={setup.on ? `On: ${setup.name}, ${setup.number}` : null}>
        {mayChange && <TurnOn setup={setup} />}
      </Step>
      <Step n={7} title="Say hello" text={HELLO} stands={setup.heard ? "The first message came" : null} />
      <Card title="What this inbox can't do" icon="info">
        <Markdown text={LIMITS} />
      </Card>
    </Stack>
  );
}

export function Stands({ children }: { children: string }) {
  return (
    <Row gap={1} wrap={false}>
      <Icon name="check" tone="ok" />
      <span>{children}</span>
    </Row>
  );
}

function Step(props: { n: number; title: string; text: string; stands?: string | null; children?: ReactNode }) {
  const { n, title, text, stands, children } = props;
  return (
    <Card title={`${n}. ${title}`}>
      <Stack gap={3}>
        {stands && <Stands>{stands}</Stands>}
        <Markdown text={text} />
        {children}
      </Stack>
    </Card>
  );
}

function TurnOn({ setup }: { setup: Setup }) {
  const turnOn = useCall("setup.turnOn");
  return (
    <Stack gap={2}>
      {turnOn.error && <Alert tone="danger">{turnOn.error.message}</Alert>}
      <Row>
        <Button
          variant={setup.on ? "quiet" : "main"}
          icon="power"
          call={turnOn}
          disabled={setup.accounts.number !== "connected"}
          onPress={() => void turnOn.run().catch(() => {})}
        >
          {setup.on ? "Turn on again" : "Turn on"}
        </Button>
      </Row>
    </Stack>
  );
}
