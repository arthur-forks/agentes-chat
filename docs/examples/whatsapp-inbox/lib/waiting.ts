/** What waits for the team. It is worked out where it is read, so that no two calls at once can leave it wrong. */

/** Of a message: an answer that didn't arrive, or may not have, and that nobody dealt with. */
export const IS_LOST = "state in ('unsure', 'failed') and not sent_again and not let_be";
/** Of a conversation `c`. */
export const WAITS = `(c.asked > c.answered
  or exists (select 1 from messages where conversation = c.id and ${IS_LOST}))`;
