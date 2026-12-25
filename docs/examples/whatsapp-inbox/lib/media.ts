/**
 * What WhatsApp takes, by Meta's own list for version 27.0:
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/media
 */
export const KINDS = ["image", "video", "audio", "document", "sticker"] as const;
export type Kind = (typeof KINDS)[number];

/** Meta doesn't say which megabyte it counts in. The smaller one is right in both. */
const MB = 1_000_000;
const TAKES: { kind: Kind; types: RegExp; most: number }[] = [
  { kind: "image", types: /^image\/(jpeg|png|webp)$/, most: 5 * MB },
  { kind: "video", types: /^video\/(mp4|3gpp)$/, most: 16 * MB },
  // It takes no WebM: one that holds Opus becomes a voice message on its way (`voice.ts`).
  { kind: "audio", types: /^audio\/(aac|amr|mpeg|mp4|ogg|webm)$/, most: 16 * MB },
];
export const MOST_MB = 100;
/** A WebP longer than this on a side is refused as a picture. */
const WEBP_EDGE = 4_096;

/** What a file goes out as. Whatever is no picture, video or sound to WhatsApp goes as a file. Null: it is too large. */
export function goesAs(file: { type: string; size: number; width?: number; height?: number }): Kind | null {
  const { size, width = 0, height = 0 } = file;
  const type = file.type.split(";")[0] ?? "";
  if (size > MOST_MB * MB) return null;
  if (type === "image/webp" && Math.max(width, height) > WEBP_EDGE) return "document";
  return TAKES.find(({ types, most }) => types.test(type) && size <= most)?.kind ?? "document";
}

/** How the inbox calls one, in a list or before its words. */
export const WORDS: Record<Kind, string> = {
  image: "Picture",
  video: "Video",
  audio: "Recording",
  document: "File",
  sticker: "Sticker",
};

const ENDINGS: Record<string, string> = {
  ...{ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "video/mp4": "mp4", "video/3gpp": "3gp" },
  ...{ "audio/ogg": "ogg", "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/aac": "aac", "audio/amr": "amr" },
};
/** A name for what comes without one, whose ending says what it is: Meta refuses a file whose two don't agree. */
export function nameOf(kind: Kind, type: string): string {
  const ending = ENDINGS[type.split(";")[0]?.trim() ?? ""];
  return WORDS[kind].toLowerCase() + (ending ? `.${ending}` : "");
}
