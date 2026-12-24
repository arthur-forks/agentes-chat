/** What a reply shows of the Workspace apps its agent worked on (`meta.workspaceApps`), one card per app: how the last try ended. */
export interface AppCardState {
  /** Null: none was made (`refused`). */
  appId: string | null;
  name: string;
  /** The Version it is about; where a change failed, the live one it leaves as it was. */
  version?: number;
  /**
   * `waiting`: built, and something in it has to be approved first. `ready`: built, and its owner's word makes it live.
   * `held`: built for its agent to try first.
   */
  state: "live" | "waiting" | "ready" | "held" | "failed" | "refused";
  /** `failed`: the Version that was built all the same and only waits for the reason in its way to pass. */
  kept?: number;
  /** Why, as a word of the API's errors, where the source is not at fault. */
  code?: string;
  /** The limit a build met, by its name in the build's problems. */
  limit?: string;
  /** The number `code` is about: how many Drafts one person may have, how many apps the workspace, or a storage limit's bytes. */
  max?: number;
  /** `refused` for the workspace's apps: how many it has of those. */
  count?: number;
  /** `live`: it has a page to open. */
  page?: boolean;
  /** Whom it was made or changed for. */
  forUserId: string;
  /** Whose app it is, where that isn't who it was made for. Null: nobody's now. */
  ownerUserId?: string | null;
  /** Others may use it: it is no Draft. */
  shared?: boolean;
  /** The accounts it uses that nobody had connected as the reply was written: whoever may connect one does it from here. */
  accounts?: string[];
  /** What it asks to reach (`requests.ts`): its card stands under this one, for its owner and whoever decides. */
  requestId?: string;
}

/** The most cards of one reply. */
const APP_CARDS_MAX = 4;

const STATES: readonly string[] = [
  "live",
  "waiting",
  "ready",
  "held",
  "failed",
  "refused",
] satisfies AppCardState["state"][];

/** The cards with the one a tool's `data.workspaceApp` holds, which takes the place of the same app's before it. */
export function withAppCard(cards: readonly AppCardState[] = [], given: unknown): AppCardState[] | undefined {
  const card = given as AppCardState | undefined;
  if (!card || typeof card.name !== "string" || typeof card.forUserId !== "string" || !STATES.includes(card.state))
    return cards.length > 0 ? [...cards] : undefined;
  const same = (one: AppCardState) => (card.appId === null ? one.code === card.code : one.appId === card.appId);
  // What it asked earlier in the reply still stands, or leads to what took its place.
  const asked = cards.find(same)?.requestId;
  return [...cards.filter((one) => !same(one)), { ...(asked ? { requestId: asked } : {}), ...card }].slice(
    -APP_CARDS_MAX,
  );
}
