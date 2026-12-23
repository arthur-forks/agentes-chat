/** What a reply shows of the Workspace apps its agent worked on (`meta.workspaceApps`), one card per app: how the last try ended. */
export interface AppCardState {
  /** Null: none was made (`refused`). */
  appId: string | null;
  name: string;
  /** The Version it is about; where a change failed, the live one it leaves as it was. */
  version?: number;
  /** `waiting`: built, and something in it has to be approved first. */
  state: "live" | "waiting" | "failed" | "refused";
  /** Why, as a word of the API's errors, where the source is not at fault. */
  code?: string;
  /** The limit a build met, by its name in the build's problems. */
  limit?: string;
  /** The number `code` is about: how many Drafts one person may have, or how many bytes a storage limit is. */
  max?: number;
  /** `live`: it has a page to open. */
  page?: boolean;
  /** Its owner: the only person who can use a Draft. */
  forUserId: string;
}

/** The most cards of one reply. */
const APP_CARDS_MAX = 4;

const STATES: readonly string[] = ["live", "waiting", "failed", "refused"] satisfies AppCardState["state"][];

/** The cards with the one a tool's `data.workspaceApp` holds, which takes the place of the same app's before it. */
export function withAppCard(cards: readonly AppCardState[] = [], given: unknown): AppCardState[] | undefined {
  const card = given as AppCardState | undefined;
  if (!card || typeof card.name !== "string" || typeof card.forUserId !== "string" || !STATES.includes(card.state))
    return cards.length > 0 ? [...cards] : undefined;
  const same = (one: AppCardState) => (card.appId === null ? one.code === card.code : one.appId === card.appId);
  return [...cards.filter((one) => !same(one)), card].slice(-APP_CARDS_MAX);
}
