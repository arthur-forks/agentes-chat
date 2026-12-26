/** Why a paper isn't there yet, or is left to a person: one word in the tables, and what people read for it. */
export const WHY = {
  password: "The portal didn't take the password. Connect the account again and it goes on by itself",
  account: "No account is connected for this portal, or it stopped working. Connect it and it goes on by itself",
  owes: "The portal says that something is owed or missing. Settle it there, then try again",
  not_ready: "The portal is still making it",
  closed: "The portal is closed for the night",
  down: "The portal didn't answer as it should",
  cut_off: "The visit was cut off",
  not_pdf: "What the portal sent isn't a PDF",
  changed: "The portal's page changed, and the agent didn't find the document either",
  captcha: "Somebody has to answer the portal's question",
  nobody: "Nobody came to the page the portal asked a question on",
  given_up: "Whoever came to the page couldn't get past it",
  browser: "The browser wasn't free, or the computer opens none for this app",
  time: "The date came first",
} as const;
export type Why = keyof typeof WHY;

/** Why a client has no draft yet. */
export const MAIL_WHY = {
  nobody: "Nobody looks after this client",
  not_lent: "Whoever looks after this client hasn't let the app use their mailbox while they are away",
  refused: "The mailbox didn't take the draft",
} as const;
export type MailWhy = keyof typeof MAIL_WHY;
