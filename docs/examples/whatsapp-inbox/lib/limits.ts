/** How long a person may be written to freely after they last wrote. Meta's rule. */
export const WINDOW = "24 hours";
/** The longest text WhatsApp takes. */
export const TEXT_CHARS = 4096;
/** How long Meta has to answer a call. */
export const META_MS = 20_000;
/** How often an answer is handed over while Meta is away or busy. The waits between them come to 15 minutes. */
export const TRIES = 6;
/** The most conversations one list holds: what a page is answered may weigh 256 KB. */
export const MOST = 300;
