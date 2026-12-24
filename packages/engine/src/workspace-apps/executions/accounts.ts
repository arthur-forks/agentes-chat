/** The App accounts an execution asks with (ADR 0408 §7). Not in `state.ts`: accounts load what loads that one again. */
import { type AccountsAsking, accountsAsked } from "../accounts/service";
import type { AppVersion } from "../versions";
import type { Execution } from "./state";

/** Nobody is behind one, whoever started it: of a person's own accounts it uses the ones lent for when they are away. */
export const executionAccounts = (
  { declaration }: Pick<AppVersion, "declaration">,
  { startedBy: { person, agent } }: Pick<Execution, "startedBy">,
): AccountsAsking => accountsAsked(declaration, { via: "execution", person, agent });
