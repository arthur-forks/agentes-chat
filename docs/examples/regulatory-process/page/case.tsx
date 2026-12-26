/** One client's month: each document and what a person can do about it, then the email. */
import {
  Alert,
  BackRow,
  Button,
  Card,
  Chip,
  type ChipProps,
  Confirm,
  connect,
  MenuItem,
  MoreMenu,
  Page,
  Row,
  Section,
  Skeleton,
  Stack,
  type ToolOutput,
  useCall,
  useLocale,
  useViewer,
  useWatch,
  WatchView,
} from "@agenteschat/app-kit";
import { File, FilePicker } from "@agenteschat/app-kit/files";
import { Person } from "@agenteschat/app-kit/things";
import { useState } from "react";
import { lastDay, Stands, useMonth } from "./parts";

type Its = Record<"client" | "month", string>;
type Read = ToolOutput<"months.open">;
type Paper = Read["papers"][number];

export function CasePlace(its: Its) {
  const { date } = useLocale();
  const called = useMonth();
  const read = useWatch("months.open", its);
  return (
    <Page
      title={read.data?.name ?? called(its.month)}
      meta={read.data && `${called(its.month)}, to be out by ${date(lastDay(read.data.due))}`}
      lead={<BackRow to={`/months/${its.month}`} title={called(its.month)} />}
      actions={read.data && <Stands state={read.data.state} />}
    >
      <WatchView watch={read} isEmpty={() => false} skeleton={<Skeleton kind="cards" />}>
        {(data) => (
          <Stack gap={6}>
            {data.isLate && (
              <Alert tone="danger" title="The date is over">
                What is tried again now gets two more days.
              </Alert>
            )}
            <Section title="Documents">
              <Stack>
                {data.papers.map((paper) => (
                  <PaperCard
                    key={paper.paper}
                    its={its}
                    paper={paper}
                    folder={data.folder}
                    isDrafted={data.draftedBy !== null}
                  />
                ))}
              </Stack>
            </Section>
            {data.state !== "left" && <Email its={its} read={data} />}
          </Stack>
        )}
      </WatchView>
    </Page>
  );
}

const PAPERS: Record<Paper["state"], { title: string; tone: ChipProps["tone"] }> = {
  hand: { title: "Needs a person", tone: "waiting" },
  open: { title: "Collecting", tone: "info" },
  got: { title: "Here", tone: "done" },
  left: { title: "Left out", tone: "neutral" },
};
/** Said only where somebody had a part in it: by itself is how it is meant to be. */
const HOW = {
  person: "A person got past the portal's page",
  agent: "An agent found it on a page that had changed",
  hand: "Added by hand",
};

function PaperCard(props: { its: Its; paper: Paper; folder: string | null; isDrafted: boolean }) {
  const { its, paper, folder, isDrafted } = props;
  const { when } = useLocale();
  const again = useCall("months.again");
  const add = useCall("months.add");
  const leave = useCall("months.leave");
  const [isLeaving, setLeaving] = useState(false);
  const { state, how, why, tries, at } = paper;
  const one = { ...its, paper: paper.paper };
  const error = again.error ?? add.error ?? leave.error;
  const isMissing = state === "hand" || state === "open";
  return (
    <Card
      title={paper.name}
      meta={paper.portal}
      actions={
        <Row wrap={false}>
          <Chip size="sm" tone={PAPERS[state].tone}>
            {PAPERS[state].title}
          </Chip>
          {isMissing && (
            <MoreMenu label={`More for ${paper.name}`} loading={leave.pending}>
              <MenuItem icon="block" call={leave} onPress={() => setLeaving(true)}>
                Leave it out this month
              </MenuItem>
            </MoreMenu>
          )}
        </Row>
      }
    >
      <Stack gap={3}>
        {error && <Alert tone="danger">{error.message}</Alert>}
        {why && (
          <span>
            {why}.
            {state === "open" &&
              tries > 0 &&
              ` Tried ${tries === 1 ? "once" : `${tries} times`}, and it is tried again.`}
            {state === "hand" && at && ` Since ${when(at)}.`}
          </span>
        )}
        {how && how !== "itself" && <span>{HOW[how]}.</span>}
        {paper.file && <File file={paper.file} />}
        {state === "hand" && (
          <Row>
            {paper.isAccount && (
              <Button variant="main" icon="plug" onPress={() => connect(paper.account)}>
                Connect the account
              </Button>
            )}
            <Button icon="refresh" call={again} onPress={() => void again.run(one).catch(() => {})}>
              Try again
            </Button>
          </Row>
        )}
        {state === "hand" && (
          <FilePicker
            title="Add the file by hand"
            max={1}
            to={folder}
            disabled={add.pending}
            onAdd={([file]) => {
              if (file) void add.run({ ...one, path: file.path }).catch(() => {});
            }}
          />
        )}
        {state === "left" && (
          <>
            {isDrafted && (
              <span>Collected after all, it gets a new draft. The one that is there stays until you delete it.</span>
            )}
            <Row>
              <Button icon="refresh" call={again} onPress={() => void again.run(one).catch(() => {})}>
                Collect it after all
              </Button>
            </Row>
          </>
        )}
      </Stack>
      <Confirm
        open={isLeaving}
        onClose={() => setLeaving(false)}
        title={`Leave out "${paper.name}"?`}
        action="Leave it out"
        onPress={() => {
          setLeaving(false);
          void leave.run(one).catch(() => {});
        }}
      >
        The app stops looking for it this month, and the email goes without it.
      </Confirm>
    </Card>
  );
}

function Email({ its, read }: { its: Its; read: Read }) {
  const viewer = useViewer();
  const draft = useCall("months.draft");
  const { state, email, keeper, zip, draftedBy, isAttached, mailWhy } = read;
  const isKeeper = keeper === viewer.id;
  return (
    <Section
      title="Email"
      hint="It is a draft in the mailbox of whoever looks after the client. This app sends nothing: a person reads it and sends it."
    >
      <Card
        title={email}
        meta={
          keeper ? (
            <>
              Looked after by <Person id={keeper} />
            </>
          ) : (
            "Nobody looks after this client"
          )
        }
      >
        <Stack gap={3}>
          {draft.error && <Alert tone="danger">{draft.error.message}</Alert>}
          {draftedBy ? (
            <span>
              The draft is in the mailbox of <Person id={draftedBy} />
            </span>
          ) : (
            <span>
              {state === "mail"
                ? `${mailWhy ?? "The draft is being made"}.`
                : "The draft is made once every document is here or was left out."}
            </span>
          )}
          {zip && <File file={zip} />}
          {draftedBy && !isAttached && (
            <Alert tone="warn">
              The documents are too large for an email. Download the zip and send it another way.
            </Alert>
          )}
          {state === "mail" && mailWhy && (
            <Row>
              <Button variant="main" icon="mail" call={draft} onPress={() => void draft.run(its).catch(() => {})}>
                Make the draft in my mailbox
              </Button>
              {isKeeper && (
                <Button icon="plug" onPress={() => connect("mail")}>
                  Let it do so by itself
                </Button>
              )}
            </Row>
          )}
        </Stack>
      </Card>
    </Section>
  );
}
