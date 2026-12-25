/** The files of a conversation: one that came with a message, and those somebody adds to their answer. */
import { Alert, Button, Icon, List, Row, type ToolOutput, useCall, useWatch } from "@agenteschat/app-kit";
import { type AddedFile, File, FilePicker, Image, Recorder, type ShownFile, Sound } from "@agenteschat/app-kit/files";
import { useEffect, useRef } from "react";
import { FILES } from "../lib/limits";
import { MOST_MB, WORDS } from "../lib/media";
import { sentence } from "./names";

type Message = ToolOutput<"inbox.read">["messages"][number];
type Its = NonNullable<Message["file"]>;

/** What came with a message, or went out with one. `from`: whose it is. */
export function MessageFile({ id, file, from }: { id: string; file: Its; from: string }) {
  const { kind, name, kept } = file;
  if (!kept) return <NotHere id={id} file={file} />;
  const label = `${WORDS[kind]} from ${from}`;
  if (kind === "image" || kind === "sticker")
    return <Image className={kind === "sticker" ? "wa-sticker" : undefined} file={kept} label={label} />;
  if (kind !== "audio")
    return (
      <div className="wa-file">
        <File file={{ ...kept, name }} />
      </div>
    );
  return (
    <div className="wa-file wa-sound">
      <Sound file={kept} label={label} />
    </div>
  );
}

function NotHere({ id, file: { kind, name, problem, again } }: { id: string; file: Its }) {
  const fetchAgain = useCall("inbox.fetch");
  return (
    <>
      <div className="wa-text">
        <Row gap={1} align="start" wrap={false}>
          <Icon name={problem ? "alert" : "clock"} tone={problem ? "danger" : "muted"} />
          <span>
            {kind === "document" ? name : WORDS[kind]}
            {problem ? ` isn't here. ${sentence(problem)}` : " is on its way."}
          </span>
        </Row>
      </div>
      {again && (
        <Button
          size="sm"
          icon="refresh"
          call={fetchAgain}
          onPress={() => void fetchAgain.run({ message: id }).catch(() => {})}
        >
          Fetch it again
        </Button>
      )}
      {fetchAgain.error && <Alert tone="danger">{fetchAgain.error.message}</Alert>}
    </>
  );
}

type Look = ToolOutput<"inbox.added">["files"][number];

/** What a person added to an answer, as they can look at it and hear it before it goes. */
export function useAdded(conversation: string, files: AddedFile[]) {
  const paths = files.map(({ path }) => path);
  const { data, error } = useWatch(paths.length > 0 ? "inbox.added" : null, { conversation, paths });
  // With one more file it is another Watch: what is known of the others stays on the page until that one answers.
  const known = useRef(new Map<string, Look>());
  useEffect(() => {
    for (const one of data?.files ?? []) known.current.set(one.path, one);
  }, [data]);
  const added = files.map((file) => ({
    file,
    look: data?.files.find(({ path }) => path === file.path) ?? known.current.get(file.path),
  }));
  return { added, error };
}
type Added = ReturnType<typeof useAdded>["added"][number];

/** Whether it is known by now that one of them can't go. */
export const isStuck = (added: Added[]) => added.some(({ look }) => look && (!look.kept || !look.kind));

function aboutIt({ file, look }: Added): string | undefined {
  if (!look?.kept) return undefined;
  if (!look.kind) return `WhatsApp takes no file over ${MOST_MB} MB`;
  const isMedia = /^(image|video|audio)\//.test(file.type);
  return isMedia && look.kind === "document" ? "Goes as a file to download" : undefined;
}

export function AddedFiles({ added, onRemove }: { added: Added[]; onRemove: (path: string) => void }) {
  return (
    <List label="Files of your answer">
      {added.map((one) => {
        const { file, look } = one;
        const shown: ShownFile | null = look ? look.kept : { ...file, ref: null };
        const remove = (
          <Button size="sm" icon="close" label={`Remove ${file.name}`} onPress={() => onRemove(file.path)} />
        );
        if (look?.kind !== "audio" || !look.kept)
          return <File key={file.path} file={shown} meta={aboutIt(one)} actions={remove} />;
        return (
          <div key={file.path} className="wa-sound wa-line">
            <Row wrap={false} justify="between">
              <Sound className="wa-grows" file={shown} label={file.name} />
              {remove}
            </Row>
          </div>
        );
      })}
    </List>
  );
}

/** Adding files: chosen, dropped, pasted anywhere on the page, or recorded. */
export function AddFiles(props: {
  to: string | null;
  many: number;
  disabled: boolean;
  onAdd: (files: AddedFile[]) => void;
}) {
  const { to, many, disabled, onAdd } = props;
  const isFull = many >= FILES;
  // A phone that is interrupted gives one recording as two.
  const hasRoomForTwo = many <= FILES - 2;
  return (
    <Row>
      <FilePicker
        to={to}
        max={Math.max(1, FILES - many)}
        title="Add files"
        disabled={disabled || isFull}
        onAdd={onAdd}
      />
      <Recorder
        to={to}
        title="Record a voice message"
        disabled={disabled || !hasRoomForTwo}
        onAdd={(file) => onAdd([file])}
      />
    </Row>
  );
}
