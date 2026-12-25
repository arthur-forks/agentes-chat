/** What the phone's connection brings, as the inbox's own rows. */
import { unwrapMessage, type WaIncomingMessageEvent } from "zapo-js";
import { type Proto, proto } from "zapo-js/proto";
import { isLidJid, isUserJid } from "zapo-js/protocol";
import { INSTEAD, kept, type NewMessage, safeName } from "../incoming";
import { type Kind, nameOf } from "../media";

/** WhatsApp's own number, whose words are for whoever has the phone. */
const THEIRS = ["0"];
export const digitsOf = (jid: string | null | undefined) =>
  jid && isUserJid(jid) ? (/^\d+/.exec(jid)?.[0] ?? null) : null;
export const lidOf = (jid: string | null | undefined) =>
  jid && isLidJid(jid) ? (/^\d+/.exec(jid)?.[0] ?? null) : null;

/** What a message says. Null: nothing that people see, such as a word between the person's own devices. */
export interface Said {
  body: string;
  asks: boolean;
  kind?: Kind;
  file?: string;
  source?: string;
}

const FILES = {
  imageMessage: "image",
  videoMessage: "video",
  ptvMessage: "video",
  audioMessage: "audio",
  documentMessage: "document",
  stickerMessage: "sticker",
} as const satisfies Partial<Record<keyof Proto.IMessage, Kind>>;
/** They carry something for the devices alone. */
const UNSEEN = new Set([
  "senderKeyDistributionMessage",
  "messageContextInfo",
  "deviceSentMessage",
  "keepInChatMessage",
]);

export function read(given: Proto.IMessage): Said | null {
  const message = (unwrapMessage(given) ?? given) as Proto.IMessage;
  const text = message.conversation || message.extendedTextMessage?.text;
  if (text) return { body: kept(text), asks: true };
  for (const [field, kind] of Object.entries(FILES) as [keyof typeof FILES, Kind][]) {
    const its = message[field] as (Proto.Message.IDocumentMessage & Proto.Message.IImageMessage) | null | undefined;
    if (!its) continue;
    const source = proto.Message.encode({ [field]: its }).finish();
    return {
      body: kept(its.caption ?? ""),
      asks: true,
      kind,
      file: safeName(its.fileName || nameOf(kind, its.mimetype ?? "")),
      source: Buffer.from(source).toString("base64"),
    };
  }
  if (message.reactionMessage) {
    const { text: emoji } = message.reactionMessage;
    return { body: emoji ? kept(`[Reacted with ${emoji}]`) : "[Took a reaction back]", asks: false };
  }
  if (message.protocolMessage) {
    const { type, editedMessage } = message.protocolMessage;
    const { REVOKE, MESSAGE_EDIT } = proto.Message.ProtocolMessage.Type;
    if (type === REVOKE) return { body: "[Took a message back]", asks: false };
    const now = type === MESSAGE_EDIT && editedMessage ? read(editedMessage) : null;
    return now && { body: `[Changed a message, which now says:] ${now.body}`, asks: true };
  }
  const chosen =
    message.buttonsResponseMessage?.selectedDisplayText ||
    message.templateButtonReplyMessage?.selectedDisplayText ||
    message.listResponseMessage?.title;
  if (chosen) return { body: kept(chosen), asks: true };
  const what = Object.keys(message).filter((key) => !UNSEEN.has(key) && message[key as keyof Proto.IMessage] != null);
  if (what.length === 0) return null;
  const known = what.some((key) => /^(liveL|l)ocation/.test(key))
    ? INSTEAD.location
    : what.some((key) => /^contact/.test(key))
      ? INSTEAD.contacts
      : "something";
  return { body: `[Sent ${known} that this inbox can't show]`, asks: true };
}

/** Whom a conversation is with. Null: a group, a channel, the person's own notes, or WhatsApp itself. */
export function personOf(own: (string | null)[], ...jids: (string | null | undefined)[]) {
  const number = jids.map(digitsOf).find(Boolean) ?? null;
  const lid = jids.map(lidOf).find(Boolean) ?? null;
  const person = number ?? (lid && `${lid}@lid`);
  if (!person || own.includes(number ?? "-") || own.includes(lid ?? "-") || THEIRS.includes(person)) return null;
  return { person, number, lid, jid: jids[0] ?? null };
}

/** `pairedAt`: what was written before it is of the time before. */
export function asRow(event: WaIncomingMessageEvent, own: (string | null)[]): NewMessage | null {
  const { key, message, pushName, timestampSeconds } = event;
  if (key.isGroup || key.isBroadcast || key.isNewsletter || !key.id || !message) return null;
  const whom = personOf(own, key.remoteJid, key.remoteJidAlt);
  const said = whom && read(message);
  if (!said) return null;
  return {
    ...{ ...whom, ...said, wamid: key.id, way: "phone" },
    ...{ name: (!key.fromMe && kept(pushName ?? "")) || null, mine: key.fromMe ? "sent" : null },
    at: new Date((timestampSeconds ?? Date.now() / 1000) * 1000).toISOString(),
    ...{ theirs: !key.fromMe, asks: said.asks && !key.fromMe },
  };
}
