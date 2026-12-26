/** Whose clock the app goes by. A schedule's times are in the source alone, so another time or place is a new Version. */
export const TIMEZONE = "America/Sao_Paulo";
/** The day a month's work begins, and the day of that month by which every client's documents have to be out. */
export const FIRST_DAY = { cron: "0 6 1 * *", timezone: TIMEZONE };
export const DUE_DAY = 20;
/** When somebody is asked to come to a page: on weekdays, from this hour until before that one. */
export const DESK_HOURS = { from: 9, until: 17 };
/** Weekday mornings: who hears that a date is at risk, and how many days before it. */
export const MORNING = { cron: "30 8 * * 1-5", timezone: TIMEZONE };
export const RISK_DAYS = 7;

/** How many portals are open at once. An app gets half of its computer's browsers, and the rest of these wait for one. */
export const VISITS_AT_ONCE = 4;
/** How long one go at a portal may take, a slow page and a file among it. */
export const VISIT_TIME = "20 minutes";
/** The waits after a go that failed, in minutes: a day in all, so that a portal may be down for a night. Then a person hears. */
export const AGAIN_MINUTES = [5, 15, 60, 180, 360, 360, 360];
/** Seen twice in a row, a page without what the app looks for has changed. Once, it may only have been slow. */
export const CHANGED_TWICE = 2;
/** How long somebody has to come to a page, and how often one is asked for before the paper is left to do by hand. */
export const DESK_WAIT = "30 minutes";
export const DESK_TRIES = 3;
/** What the agent has for finding a link on a page that changed. */
export const LOOK_WAIT = "30 minutes";
export const LOOK_USD = 0.3;
export const LINKS = 200;
export const LINK_CHARS = 200;
/** How long a paper that somebody has tried again after its date may take, in days. */
export const EXTRA_DAYS = 2;

/** The largest zip that goes in an email. Written as text it is a third larger, and most mailboxes take 25 MB. */
export const ATTACHED_BYTES = 18_000_000;
/** After how long the app takes it that somebody's press for a draft was cut off. */
export const DRAFTING_MINUTES = 10;
/** The most clients an app looks after, and the most added at once. */
export const CLIENTS = 1000;
export const PASTED = 500;
