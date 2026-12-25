import type { AppMessageRef } from "@agenteschat/client";
import { useSyncExternalStore } from "react";

/*
 * The page of the app that its conversation was opened from (ADR 0412 §12), which a route can't carry: quoted over the
 * field, and sent with the next message.
 */

const abouts = new Map<string, AppMessageRef>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** What the next message of the conversation `channelId` is about. Null: nothing, by its × or once a message took it. */
export function setAppAbout(channelId: string, ref: AppMessageRef | null): void {
  if (ref) abouts.set(channelId, ref);
  else if (!abouts.delete(channelId)) return;
  for (const listener of listeners) listener();
}
export const useAppAbout = (channelId: string): AppMessageRef | null =>
  useSyncExternalStore(subscribe, () => abouts.get(channelId) ?? null);
