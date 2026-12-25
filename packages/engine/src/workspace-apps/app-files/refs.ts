/**
 * What stands for a file on an app's page (ADR 0415 §5): the server makes it as the app's code hands the file to one
 * person, and it opens that file for that person in that app, for an hour at most. Nothing of it is kept: it says what it
 * is of, and carries what only this server makes of that and of whose it is. What it opens is weighed each time it is used
 * (`../page-files.ts`), so a reference is no right to anything by itself.
 */
import { timingSafeEqual } from "node:crypto";
import { APP_FILE_REF_MS, APP_FILE_REF_STEP_MS } from "@agenteschat/adapters";
import { z } from "zod";
import { appFileRefMac } from "../../crypto";

/** Whose it is, and in which app. */
export interface RefReader {
  orgId: string;
  appId: string;
  userId: string;
}
/**
 * `own`: one of the app's files, by its row, which a replaced one no longer has. A file of the workspace's: by the Need it
 * is read through, or `as` the person whose Lent view it is read through.
 */
export type RefOf =
  | { own: string }
  | { need: string; file: string }
  | { as: string; file: string }
  | { folder: string };

const packed = z.union([
  z.tuple([z.literal("own"), z.uuid(), z.number()]),
  z.tuple([z.literal("place"), z.string(), z.uuid(), z.number()]),
  z.tuple([z.literal("view"), z.string(), z.uuid(), z.number()]),
  z.tuple([z.literal("folder"), z.string(), z.number()]),
]);

export interface AppFileRefs {
  make(reader: RefReader, of: RefOf): string;
  /** Null: no reference of this person's in this app, whatever it is. */
  open(reader: RefReader, ref: string): { of: RefOf; isOver: boolean } | null;
}

export function createAppFileRefs({
  masterSecret,
  now = () => new Date(),
}: {
  masterSecret: string;
  now?: () => Date;
}): AppFileRefs {
  const macOf = ({ orgId, appId, userId }: RefReader, what: string) =>
    appFileRefMac(masterSecret, JSON.stringify([orgId, appId, userId, what]));
  return {
    make(reader, of) {
      // The same for all of ten minutes: an answer that changed in nothing else is the same answer.
      const until = Math.floor(now().getTime() / APP_FILE_REF_STEP_MS) * APP_FILE_REF_STEP_MS + APP_FILE_REF_MS;
      const says: z.infer<typeof packed> =
        "own" in of
          ? ["own", of.own, until]
          : "folder" in of
            ? ["folder", of.folder, until]
            : "as" in of
              ? ["view", of.as, of.file, until]
              : ["place", of.need, of.file, until];
      const what = Buffer.from(JSON.stringify(says)).toString("base64url");
      return `${what}.${macOf(reader, what).toString("base64url")}`;
    },
    open(reader, ref) {
      const [what = "", mac = "", ...more] = ref.split(".");
      const [given, ours] = [Buffer.from(mac, "base64url"), macOf(reader, what)];
      if (more.length > 0 || given.length !== ours.length || !timingSafeEqual(given, ours)) return null;
      const says = packed.parse(JSON.parse(Buffer.from(what, "base64url").toString()));
      const isOver = (says.at(-1) as number) <= now().getTime();
      if (says[0] === "own") return { of: { own: says[1] }, isOver };
      if (says[0] === "view") return { of: { as: says[1], file: says[2] }, isOver };
      if (says[0] === "folder") return { of: { folder: says[1] }, isOver };
      return { of: { need: says[1], file: says[2] }, isOver };
    },
  };
}
