/** What one of an app's files is said to be (ADR 0415 §4): by its bytes where somebody's device may open it as that. */
import { fileContentType } from "../../artifacts";
import { looksLikeSvg } from "../../live/svg";

/** Kinds that a viewer opens or plays. Said of a file only where its bytes say it too. */
const OPENED = /^(image|video|audio)\/|^application\/pdf$/;

/** What its first bytes may be, the likeliest first. Empty: none of the kinds that are opened. */
function kindsIn(head: Uint8Array): string[] {
  const ascii = (from: number, to: number) => String.fromCharCode(...head.subarray(from, to));
  const starts = (...bytes: number[]) => bytes.every((byte, i) => head[i] === byte);
  if (starts(0x89, 0x50, 0x4e, 0x47)) return ["image/png"];
  if (starts(0xff, 0xd8, 0xff)) return ["image/jpeg"];
  if (ascii(0, 4) === "GIF8") return ["image/gif"];
  if (ascii(0, 5) === "%PDF-") return ["application/pdf"];
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return ["image/webp"];
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WAVE") return ["audio/wav"];
  if (ascii(4, 8) === "ftyp") {
    const brand = ascii(8, 12);
    if (/^(avif|avis)$/.test(brand)) return ["image/avif"];
    if (/^(hei[cxms]|hev[cx]|mif1|msf1)$/.test(brand)) return ["image/heic", "image/heif"];
    if (brand === "qt  ") return ["video/quicktime"];
    if (/^M4[AB] $/.test(brand)) return ["audio/mp4"];
    return ["video/mp4", "audio/mp4"];
  }
  if (starts(0x1a, 0x45, 0xdf, 0xa3)) return ["video/webm", "audio/webm", "video/x-matroska"];
  if (ascii(0, 4) === "OggS") return ["audio/ogg", "video/ogg"];
  if (ascii(0, 4) === "fLaC") return ["audio/flac"];
  if (ascii(0, 3) === "ID3") return ["audio/mpeg"];
  // A frame of MPEG audio: layer 0 is AAC's.
  if (head[0] === 0xff && ((head[1] ?? 0) & 0xe0) === 0xe0)
    return [((head[1] ?? 0) & 0x06) === 0 ? "audio/aac" : "audio/mpeg"];
  return [];
}

/** `said`: what the app, or the service it came from, calls it. */
export function typeOf(name: string, said: string | null | undefined, head: Uint8Array): string {
  const plain = said?.split(";")[0]?.trim().toLowerCase();
  const named = fileContentType(name, said);
  const kinds = kindsIn(head);
  const [likeliest] = kinds;
  if (likeliest) return kinds.find((kind) => kind === plain) ?? kinds.find((kind) => kind === named) ?? likeliest;
  if (named === "image/svg+xml") return looksLikeSvg(head) ? named : "text/plain; charset=utf-8";
  return OPENED.test(named) ? "application/octet-stream" : named;
}
