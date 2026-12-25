import type { AppMessageRef, WorkspaceAppConversation } from "@agenteschat/client";
import { createContext, useContext } from "react";

/*
 * An app's own conversation, seen from the app (ADR 0412 §12): the chat shown beside it reads what the next message is
 * about, and sends a message's line about the page back to it. A module of its own, with nothing of the app's page in it,
 * so every conversation can read it.
 */

/** What of the app a message can be about, each dropped on its own. */
export type AppAsked = "page" | "version" | "mark";

export interface AppTalk {
  appId: string;
  said: WorkspaceAppConversation;
  /** The conversation's root (the panel's thread), once it exists. */
  rootId: string | null;
  /** What the next message is about: over the composer, and on what is sent there. */
  about: AppMessageRef | null;
  drop(what: AppAsked): void;
  /** A message carried it. */
  sent(): void;
  /** Where the conversation covers the page: out of its way, to mark an element. */
  mark: (() => void) | null;
  /** The composer takes the focus each time it is another number. */
  focused: number;
  /** A message's line about the page was pressed: the page goes there, and shows the element. */
  reveal(ref: AppMessageRef, messageId: string): void;
}

export const AppTalkContext = createContext<AppTalk | null>(null);

/** The app open beside this conversation, if any. */
export const useAppTalk = () => useContext(AppTalkContext);

/** What an entry of the history says of an app's page that opens with its conversation: at a message, or as it stands. */
export interface OpensTalk {
  appTalk?: string | true;
}
