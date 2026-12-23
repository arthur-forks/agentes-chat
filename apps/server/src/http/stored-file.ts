import { attachmentDisposition } from "@agenteschat/adapters";
import type { StoredDownload } from "@agenteschat/engine";
import type { Context } from "hono";
import { etagMatches, storedResponse } from "./byte-range";

/** How long the bucket's link a download is sent to lives. */
const FILE_LINK_TTL_SECONDS = 3600;

/** A download's headers: always an attachment, never sniffed as another type, never run as a page. */
export const attachmentHeaders = (file: { contentType: string; filename: string }) => ({
  "content-type": file.contentType,
  "content-disposition": attachmentDisposition(file.filename),
  "x-content-type-options": "nosniff",
  "content-security-policy": "sandbox",
});

/**
 * A version's stored bytes. A download (a navigation) goes to the bucket's signed link. Everything else gets the
 * bytes from us, read in parts as they go: a script's fetch (the previews: the bucket may allow no CORS), apps that
 * send no fetch metadata, and a video or a sound in the page. Those never go to the bucket's own address, which some
 * networks refuse (its TLS reset by name) while ours stays reachable: an element sent there sat black or failed,
 * while the same file played from us in the viewer. An asked version never changes, so it is cached for good; the
 * newest is checked again each time.
 */
export async function storedFile(c: Context, file: StoredDownload, versioned: boolean) {
  if (c.req.header("sec-fetch-mode") === "navigate") {
    const url = await file.store.signedUrl(file.key, {
      expiresInSeconds: FILE_LINK_TTL_SECONDS,
      filename: file.filename,
      contentType: file.contentType,
    });
    if (url) {
      return new Response(null, { status: 302, headers: { location: url, "cache-control": "private, no-store" } });
    }
  }
  const etag = `"${file.sha256}"`;
  const headers = {
    ...attachmentHeaders(file),
    // no-transform: no proxy rewrites the bytes (Cloudflare's email obfuscation edits text/html).
    "cache-control": versioned
      ? "private, max-age=31536000, immutable, no-transform"
      : "private, no-cache, no-transform",
    etag,
  };
  if (etagMatches(c.req.header("if-none-match"), etag)) return new Response(null, { status: 304, headers });
  // A part of another version than the one the client holds (`If-Range`) would mix two files: the whole one instead.
  const ifRange = c.req.header("if-range");
  return storedResponse(file, ifRange && ifRange !== etag ? undefined : c.req.header("range"), headers);
}
