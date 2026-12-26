/** The portals, by the names of their browsers in `index.ts`. */
import { z } from "@agenteschat/app";
import { city } from "./city";
import { fund } from "./fund";
import { revenue } from "./revenue";

export { attempt, type Got, gotOf, type Help } from "./portal";
export const PORTALS = { revenue, city, fund };
export type PortalName = keyof typeof PORTALS;
export const PortalName = z.enum(["revenue", "city", "fund"]);
export const portals = PortalName.options;
/** Which portal's account that is. */
export const portalOf = (account: string) => portals.find((name) => PORTALS[name].account === account);
