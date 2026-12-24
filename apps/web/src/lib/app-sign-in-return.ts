import { useSyncExternalStore } from "react";

/**
 * A sign-in at an app's service the person came back from (ADR 0408 §6): the id its return address brought, taken out of
 * the page's own as the app opens (`return-notices.ts`), until the workspace says how it ended (`SignInReturn`).
 */
let back: string | null = null;
const listeners = new Set<() => void>();

export function setSignInReturn(id: string | null) {
  back = id;
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export const useSignInReturn = () => useSyncExternalStore(subscribe, () => back);
