/**
 * An App package's file (ADR 0403 §11): a zip of one Version's source as it is, and beside it one file that says which app
 * it is. Whatever reads one here takes it for hostile: nothing is unpacked before its limits are checked, and what the
 * file says of itself is shown and never trusted.
 */
import { crc32 } from "node:zlib";
import {
  APP_NAME_CHARS,
  APP_PACKAGE_BYTES,
  APP_PACKAGE_SAYS_BYTES,
  APP_SOURCE_BYTES,
  APP_SOURCE_FILE_BYTES,
  APP_SOURCE_FILES,
  type AppSourceFile,
} from "@agenteschat/adapters";
import { APP_PACKAGE_FILE } from "@agenteschat/adapters/app-sandbox/build/source";
import { z } from "zod";
import { ValidationError } from "../../errors";
import { inflateZipEntry, listZip, type ZipListing, zip } from "../../zip";
import type { AppVersion } from "../versions";

const FORMAT = "agenteschat.app";
/** What this server writes, and the most it reads: a later server's file may mean something else by the same words. */
const FORMAT_VERSION = 1;
const MiB = 1024 * 1024;

/** What a package says of itself. Anyone can write that, so it finds nothing but what to ask the person. */
export interface AppPackageSays {
  name: string;
  /** Which app it is, wherever its packages go (`workspace_apps.origin_id`), and the number its Version had there. */
  origin: { id: string; version: number };
}

const Says = z.object({
  formatVersion: z.literal(FORMAT_VERSION),
  name: z.string().trim().min(1).max(APP_NAME_CHARS),
  origin: z.object({ id: z.uuid(), version: z.int().min(1).max(2_147_483_647) }),
});

/** Writes one. The same Version gives the same bytes, wherever and whenever it is written. */
export function writeAppPackage(
  { number, declaration }: Pick<AppVersion, "number" | "declaration">,
  originId: string,
  files: readonly AppSourceFile[],
): Uint8Array {
  const says = {
    format: FORMAT,
    formatVersion: FORMAT_VERSION,
    name: declaration.name,
    mark: declaration.mark,
    origin: { id: originId, version: number },
    declaration,
  };
  return zip([
    [APP_PACKAGE_FILE, `${JSON.stringify(says, null, 2)}\n`],
    ...files.map(({ path, data }): [string, Uint8Array] => [path, data]),
  ]);
}

const notOne = () =>
  new ValidationError("This file isn't an App package. Nothing was kept.", "workspace_app.package_not_one");
const newer = () =>
  new ValidationError(
    "This App package was made by a later version of the server than this one, which can't read it. Nothing was kept.",
    "workspace_app.package_newer",
  );
const damaged = () =>
  new ValidationError(
    "This App package is damaged: something in it can't be read as it was written. Nothing was kept.",
    "workspace_app.package_damaged",
  );
export const packageTooLarge = () =>
  new ValidationError(
    "This App package holds more than an app may have. Nothing was kept.",
    "workspace_app.package_too_large",
    { maxMb: APP_SOURCE_BYTES / MiB, files: APP_SOURCE_FILES },
  );

/** Reads one, or throws why it can't be: `workspace_app.package_not_one`, `_newer`, `_damaged` or `_too_large`. */
export function readAppPackage(bytes: Uint8Array): { says: AppPackageSays; files: AppSourceFile[] } {
  if (bytes.byteLength > APP_PACKAGE_BYTES) throw packageTooLarge();
  const entries = listed(bytes);
  const [own, ...more] = entries.filter(({ path }) => path === APP_PACKAGE_FILE);
  if (!own) throw notOne();
  const source = entries.filter((entry) => entry !== own);
  if (own.size > APP_PACKAGE_SAYS_BYTES || source.length > APP_SOURCE_FILES) throw packageTooLarge();
  // By what the archive says its files hold, which is the most that is unpacked of any.
  if (source.some(({ size }) => size > APP_SOURCE_FILE_BYTES)) throw packageTooLarge();
  if (source.reduce((sum, { size }) => sum + size, 0) > APP_SOURCE_BYTES) throw packageTooLarge();
  if (more.length > 0 || new Set(source.map(({ path }) => path)).size < source.length) throw damaged();
  // A link's bytes are a path to somewhere, which would be taken for its file's words.
  if (entries.some(({ symlink }) => symlink)) throw damaged();
  const says = said(unpacked(bytes, own));
  return { says, files: source.map((entry) => ({ path: entry.path, data: unpacked(bytes, entry) })) };
}

function listed(bytes: Uint8Array): ZipListing[] {
  try {
    return listZip(bytes);
  } catch {
    throw notOne();
  }
}

function unpacked(bytes: Uint8Array, entry: ZipListing): Uint8Array {
  let data: Uint8Array;
  try {
    data = inflateZipEntry(bytes, entry);
  } catch {
    throw damaged();
  }
  if (crc32(data) !== entry.crc) throw damaged();
  // Its own bytes: one kept as it is would hold the whole archive for as long as it is used.
  return entry.method === 0 ? data.slice() : data;
}

function said(data: Uint8Array): AppPackageSays {
  let given: unknown;
  try {
    given = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data));
  } catch {
    throw damaged();
  }
  const { format, formatVersion } = (given ?? {}) as Record<string, unknown>;
  if (format !== FORMAT) throw notOne();
  if (Number.isInteger(formatVersion) && Number(formatVersion) > FORMAT_VERSION) throw newer();
  const { data: says, success } = Says.safeParse(given);
  if (!success) throw damaged();
  return { name: says.name, origin: says.origin };
}
