/** Test fake — an app's own conversation (ADR 0412 §12), as the server's `…/workspace-apps/{app}/conversation` routes. */
import {
  type Actor,
  type ApiClient,
  ApiError,
  type AppMessageRef,
  type Message,
  type WorkspaceAppConversation,
} from "@agenteschat/client";

/** What an app's conversation is, but for what is counted of its messages. */
export type FakeAppTalk = Partial<Omit<WorkspaceAppConversation, "app" | "conversation" | "count">>;

const ids = (app: string) => ({ channelId: `app-conversation-${app}`, rootId: `app-root-${app}` });
const rootOf = ({ id, name }: { id: string; name: string }): Message => ({
  id: ids(id).rootId,
  channelId: ids(id).channelId,
  threadId: null,
  author: { type: "person", id: "u-walter" },
  body: name,
  mentionedAgentIds: [],
  agentRunId: null,
  clientId: null,
  meta: { appConversation: { appId: id, name } },
  createdAt: new Date(Date.now() - 60 * 60_000).toISOString(),
});

/** A message of the conversation: who wrote it, its words, and what of the app it is about. */
export interface FakeAppComment {
  id: string;
  by?: Actor;
  body: string;
  about?: Partial<Omit<AppMessageRef, "appId" | "name">>;
  resolved?: { by: Actor; at: string };
  meta?: Record<string, unknown>;
}

/** The app's conversation as it stands once `comments` were written there, the oldest first: its root, then theirs. */
export function fakeAppMessages(
  app: { id: string; name: string },
  comments: readonly FakeAppComment[] = [],
): Message[] {
  const { channelId, rootId } = ids(app.id);
  return [
    rootOf(app),
    ...comments.map(
      ({ id, by = { type: "person", id: "u-joao" }, body, about, resolved, meta }, i): Message => ({
        id,
        channelId,
        threadId: rootId,
        author: by,
        body,
        mentionedAgentIds: [],
        agentRunId: null,
        clientId: null,
        meta: {
          ...(about && {
            appRef: { appId: app.id, name: app.name, route: null, version: null, test: false, mark: null, ...about },
          }),
          ...(resolved && { resolved }),
          ...meta,
        },
        createdAt: new Date(Date.now() - (50 - i) * 60_000).toISOString(),
      }),
    ),
  ];
}

export function createFakeAppConversations(
  log: (method: string, ...args: unknown[]) => void,
  find: (app: string) => {
    app: { id: string; handle: string; name: string };
    talk?: FakeAppTalk;
    edits: boolean;
    isArchived: boolean;
  },
  messages: () => Message[],
): Pick<ApiClient["workspaceApps"], "conversation" | "openConversation" | "askToFix"> {
  const talkOf = (asked: string): WorkspaceAppConversation => {
    const { app, talk, edits, isArchived } = find(asked);
    if (!edits) throw new ApiError(403, "workspace_app.not_editor", "Only who may change the app reads this");
    const its = ids(app.id);
    const all = messages().filter((message) => message.channelId === its.channelId);
    return {
      app: { id: app.id, handle: app.handle, name: app.name },
      conversation: all.length > 0 ? its : null,
      count: all.filter((message) => message.threadId).length,
      unread: 0,
      mentions: 0,
      working: false,
      readerIds: ["u-walter"],
      builder: null,
      isArchived,
      ...talk,
    };
  };
  return {
    conversation: async (_, app) => talkOf(app),
    openConversation: async (orgId, app) => {
      log("workspaceApps.openConversation", orgId, app);
      const talk = talkOf(app);
      if (!talk.conversation) messages().push(rootOf(talk.app));
      return talkOf(app);
    },
    askToFix: async (orgId, app, { clientId, ...ask }) => {
      log("workspaceApps.askToFix", orgId, app, ask);
      const talk = talkOf(app);
      if (!talk.builder) throw new ApiError(409, "workspace_app.no_builder", "No agent builds this app now");
      const all = messages();
      if (!talk.conversation) all.push(rootOf(talk.app));
      const id = `fix-${all.length}`;
      const [, posted] = fakeAppMessages(talk.app, [
        {
          id,
          by: { type: "person", id: "u-walter" },
          body: "The page failed. Please find out why and fix it.",
          ...("page" in ask && { about: ask.page }),
          meta: { appFix: { errors: [{ text: "rows is undefined" }] } },
        },
      ]);
      const message = { ...(posted as Message), clientId: clientId ?? null, createdAt: new Date().toISOString() };
      all.push(message);
      return message;
    },
  };
}
