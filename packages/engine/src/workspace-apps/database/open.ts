/** Opens the apps' databases on the server's own PostgreSQL. */
import { createHash, createHmac, pbkdf2Sync } from "node:crypto";
import { createAppConnections } from "@agenteschat/adapters";
import { rowsOf, sql } from "@agenteschat/db";
import { deriveSecret } from "../../crypto";
import { type AppDatabases, type AppDatabasesOptions, createAppDatabases } from "./service";
import { type AppsLogin, loginRole } from "./shape";

/**
 * The apps' login role of one database. Its password comes out of the server's own key, so every process knows it and
 * none keeps it; its salt too, as a pooler that was given the stored form would refuse another.
 */
export function appsLogin(masterSecret: string, database: string): AppsLogin & { password: string } {
  const password = deriveSecret(masterSecret, "apps-database-login");
  const salt = Buffer.from(deriveSecret(masterSecret, "apps-database-login-salt"), "hex").subarray(0, 16);
  return { name: loginRole(database), password, secret: storedPassword(password, salt) };
}

/** PostgreSQL's stored form of a password (SCRAM-SHA-256, RFC 5803). */
function storedPassword(password: string, salt: Buffer): string {
  const iterations = 4096;
  const salted = pbkdf2Sync(password, salt, iterations, 32, "sha256");
  const keyed = (text: string) => createHmac("sha256", salted).update(text).digest();
  const stored = createHash("sha256").update(keyed("Client Key")).digest("base64");
  return `SCRAM-SHA-256$${iterations}:${salt.toString("base64")}$${stored}:${keyed("Server Key").toString("base64")}`;
}

export interface OpenAppDatabasesOptions extends Pick<AppDatabasesOptions, "db" | "log" | "blobs" | "pubsub"> {
  masterSecret: string;
  /** Where the database is, by an address that keeps a session. Null: it is built into the server, and keeps no apps. */
  url: string | null;
  /** How many connections apps' statements share in this process. */
  size: number;
  applicationName?: string;
}

/** No statement runs before `start` ended. */
export async function openAppDatabases(options: OpenAppDatabasesOptions): Promise<AppDatabases> {
  const { db, log, blobs, pubsub, masterSecret, url, size, applicationName } = options;
  if (!url) return createAppDatabases({ db, log, blobs, pubsub, connections: null, login: null });
  const [here] = rowsOf<{ name: string }>(await db.execute(sql`select current_database() as name`));
  const login = appsLogin(masterSecret, here?.name ?? "");
  const { name: username, password } = login;
  const connections = createAppConnections({ url, username, password, size, applicationName });
  return createAppDatabases({ db, log, blobs, pubsub, connections, login });
}
