/** How long a person may be written to freely after they last wrote. Meta's rule. */
export const WINDOW = "24 hours";
/** The longest text WhatsApp takes, alone and beside a picture, a video or a file. */
export const TEXT_CHARS = 4096;
export const CAPTION_CHARS = 1024;
/** How long Meta has to answer a call. */
export const META_MS = 20_000;
/** How often an answer is handed over while Meta is away or busy. The waits between them come to 15 minutes. */
export const TRIES = 6;
/** The most conversations one list holds: what a page is answered may weigh 256 KB. */
export const MOST = 300;
/** The most files one answer takes: what a person adds at once. */
export const FILES = 10;
/** How often a part of a paired phone's history is tried, a minute after another. */
export const HISTORY_TRIES = 5;
/** How much of a conversation an agent is given for a draft, in characters, how long it has, and what it may spend. One
    message of nothing but line breaks takes 20,000 of them, and the last one always has to fit. */
export const DRAFT_CHARS = 40_000;
export const DRAFT_WAIT = "15 minutes";
export const DRAFT_USD = 0.2;
