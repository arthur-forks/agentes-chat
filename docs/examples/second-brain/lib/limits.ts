/** Whose night it is. A schedule's times are in the source alone, so another time or place is a new Version. */
export const NIGHT = { cron: "0 3 * * *", timezone: "America/Sao_Paulo" };
/** How long what was said is kept once no note rests on it, and how long an answer is. */
export const KEPT_DAYS = 30;
/** How much of a channel one brief holds, in characters, of the 100,000 it may; and how many a night gives for a channel. */
export const PART_CHARS = 40_000;
export const PARTS = 20;
/** How much of one message is kept and goes into a brief. */
export const MESSAGE_CHARS = 4_000;
/** How long the agent has for one part of a night, its wait in line included, and for a question. */
export const NIGHT_WAIT = "3 hours";
export const QUESTION_WAIT = "20 minutes";
/** What an agent may spend on one part of a night, and on one question. An agent on a plan has its plan's limits. */
export const NIGHT_USD = 0.5;
export const QUESTION_USD = 0.2;
export const QUESTION_CHARS = 1_000;
/** How much is handed over for one question, and how much of each. All of it together has to fit a brief. */
export const NOTES_FOUND = 8;
export const MESSAGES_FOUND = 12;
export const SHELVED_FOUND = 5;
export const PASSAGE_CHARS = 3_000;
