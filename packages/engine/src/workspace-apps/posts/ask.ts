/** `ctx.needs.<channel>.post` and the rest as the server answers them (ADR 0409 §10; `packages/app/src/places.ts` asks). */
import { type AnswerWhole, APP_POST_CHARS, APP_POST_FILES } from "@agenteschat/adapters";
import { readCapped } from "@agenteschat/adapters/read-capped";
import { z } from "zod";
import type { AccountsAsking } from "../accounts/service";
import { NoSuchFile, NotTaken, nameOf, weighPath } from "../app-files/path";
import { isKept, link, nth } from "../asked";
import type { AppRef } from "../database";
import { refusal } from "../database/answers";
import { writeOf } from "../executions/ask";
import type { AppPlacesDeps, PlacesAsking } from "../places/ask";
import { fitWords, type SaidDeps } from "../said";
import { recordedPosts } from "../tests/records";
import { deletePost, editPost, makePost, NoSuchPost, type PostGiven } from "./post";

const need = z.string().max(100);
const id = z.string().max(100);
const words = {
  text: z.string().max(APP_POST_CHARS, `a post is at most ${APP_POST_CHARS} characters`).refine(isKept, {
    message: "it holds a character that no text has",
  }),
  link: link.optional(),
  files: z.array(z.string()).max(APP_POST_FILES, `a post takes at most ${APP_POST_FILES} files`).optional(),
};
const ASKS = {
  post: z.object({ need, nth, ...words }),
  reply: z.object({ need, nth, to: id, ...words }),
  edit: z.object({ need, nth, post: id, ...words }),
  delete: z.object({ need, nth, post: id }),
};
type What = keyof typeof ASKS;
/** What a post says, written as JSON, whichever letters it has. */
const ASK_BYTES = 1024 * 1024;
/** On an answer that says what is wrong with what was asked, as `ctx.files` has it. */
const OURS = "x-file-error";
const isId = (given: string) => z.uuid().safeParse(given).success;

/** One for each call. Null: this is no path of a channel's posts. */
export function answerPosts(
  deps: AppPlacesDeps & SaidDeps,
  app: AppRef,
  asking: PlacesAsking & AccountsAsking,
): (what: string, request: Request, whole: AnswerWhole) => Promise<Response | null> {
  // What a test posts nobody gets (ADR 0412 §6).
  const posts = app.test ? recordedPosts : { makePost, editPost, deletePost };
  /** Its words with no secret of the app's accounts in them, and its files' paths. */
  const givenOf = async (asked: { text: string; link?: string; files?: string[] }): Promise<PostGiven> => {
    const files = (asked.files ?? []).map(weighPath);
    if (new Set(files).size < files.length) throw new NotTaken("files names the same one twice");
    const names = files.map(nameOf);
    const [text, link, ...fit] = await fitWords(deps, app, asking, [asked.text.trim(), asked.link, ...names]);
    // What may hold a secret of the workspace's is posted nowhere.
    if (text === undefined || (asked.link && link === undefined) || fit.includes(undefined))
      throw refusal("unreachable", { reason: "server", retryable: true });
    if (fit.some((name, i) => name !== names[i])) throw new NotTaken("a file's name holds a secret of the app's");
    if (!text && files.length === 0) throw new NotTaken("a post has a text or a file");
    return { text, link, files };
  };
  return async (what, request, whole) => {
    if (!Object.hasOwn(ASKS, what)) return null;
    try {
      if (asking.readOnly) throw refusal("read_only");
      const body = await readCapped(new Response(request.body), ASK_BYTES);
      if (!body) throw refusal("message_too_large");
      const parsed = ASKS[what as What].safeParse(jsonIn(body));
      if (!parsed.success) {
        const [issue] = parsed.error.issues;
        throw new NotTaken(`${issue?.path.join(".") || "what was asked"}: ${issue?.message}`);
      }
      const asked = parsed.data as z.infer<(typeof ASKS)["reply"]> & z.infer<(typeof ASKS)["edit"]>;
      const place = asking.places.find((one) => one.need === asked.need);
      if (!place) throw refusal("not_bound", { what: asked.need });
      if (!place.posts) throw new NotTaken(`the app doesn't post in ${asked.need}: post: true in its Need asks to`);
      // Without it a write couldn't be told from the same one on a later try.
      if (asking.step && asked.nth === undefined) throw new NotTaken("a Step's write says which time it is");
      const target = what === "reply" ? asked.to : asked.post;
      if (what !== "post" && !isId(target)) throw new NoSuchPost(target);
      const texts = ["posts", what, asked.need, ...(what === "post" ? [] : [target])];
      const once = asking.step && writeOf(asking.step, texts, asked.nth ?? 0);
      const how = { place, once, over: asking.over, by: asking.caller.person?.id };
      if (what === "delete") {
        await posts.deletePost(deps, app, target, how);
        return Response.json(null);
      }
      const given = await givenOf(asked);
      if (what === "edit") {
        await posts.editPost(deps, app, target, given, how);
        return Response.json(null);
      }
      return await whole(() => posts.makePost(deps, app, given, how, what === "reply" ? target : undefined));
    } catch (error) {
      if (error instanceof NotTaken || error instanceof NoSuchPost)
        return Response.json({ why: error.message }, { status: 400, headers: { [OURS]: "1" } });
      if (error instanceof NoSuchFile)
        return Response.json({ missing: error.path }, { status: 404, headers: { [OURS]: "1" } });
      throw error;
    }
  };
}

function jsonIn(body: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(body));
  } catch {
    return undefined;
  }
}
