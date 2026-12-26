/** What the email says. Change the words here: whoever looks after the client reads the draft before they send it. */
import { PORTALS, type PortalName } from "./portals";

export const subject = (name: string, month: string) => `Documents of ${month}: ${name}`;

export const text = (its: { name: string; month: string; papers: string[]; isAttached: boolean }) => `Hello,

Here are the documents of ${its.month} for ${its.name}:

${its.papers.map((paper) => `- ${PORTALS[paper as PortalName].paper}`).join("\n")}

${its.isAttached ? "They are in the zip attached to this email." : "[The zip is too large for an email. Download it from the app and share it another way.]"}

Best regards
`;
