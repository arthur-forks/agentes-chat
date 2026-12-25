import { randomUUID } from "node:crypto";
import { mkdir, open, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { APP_VISIT_FILE_MS } from "@agenteschat/adapters/app-guards";
import {
  isVisitFileId,
  type VisitFile,
  type VisitFileTo,
  type VisitUploadCommand,
  visitFilePart,
} from "@agenteschat/adapters/visits";
import { RunnerError } from "./errors";
import { pullFile } from "./pull";
import { type FetchLike, PUSH_STEP_HEADER, readFrom, sendAgain } from "./push";

/** The server this computer is paired with. In system mode root adds the token, and an app's worker has none. */
export interface VisitServer {
  url: string;
  token: string;
  fetch?: FetchLike;
}

/**
 * The files one Visit has on its computer (ADR 0411 §11): what the browser wrote for a command, on its way to the server,
 * and what a page is given, for the length of that command. A folder of the Visit's own, named here, that is empty before
 * each command and gone with the Visit. The server never says a path in it, only the names it was told.
 */
export class VisitFiles {
  constructor(
    readonly folder: string,
    private readonly server: VisitServer | undefined,
  ) {}

  make = () => mkdir(this.folder, { recursive: true, mode: 0o700 });
  async clear() {
    for (const name of await readdir(this.folder).catch(() => [])) await this.gone(path.join(this.folder, name));
  }
  private gone = (one: string) => rm(one, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

  /** What is in one of its files, as the server may ask for it. */
  async told(file: string, name: string): Promise<VisitFile> {
    return { file, name, size: (await stat(path.join(this.folder, file))).size };
  }
  /** Where the runner writes one of its own making. */
  newOne() {
    const file = randomUUID();
    return { file, at: path.join(this.folder, file) };
  }

  /** To the server, a part in memory at a time. Whatever comes of it the file goes. False: there is none. */
  async send(file: unknown, to: VisitFileTo, over: AbortSignal): Promise<boolean> {
    if (!isVisitFileId(file)) return false;
    const { url, token, fetch } = this.paired();
    const handle = await open(path.join(this.folder, file), "r").catch(() => null);
    if (!handle) return false;
    try {
      const { size } = await handle.stat();
      const read = readFrom(handle);
      const signal = AbortSignal.any([over, AbortSignal.timeout(APP_VISIT_FILE_MS)]);
      for (let number = 1; (number - 1) * to.partSize < size; number++) {
        const at = (number - 1) * to.partSize;
        const headers = {
          authorization: `Bearer ${token}`,
          "content-type": "application/octet-stream",
          "x-agentes-upload-id": to.id,
          [PUSH_STEP_HEADER]: String(number),
        };
        const body = await read(at, Math.min(to.partSize, size - at));
        const address = new URL(visitFilePart(to.id, number), url).href;
        const res = await sendAgain({ fetch, signal }, address, { method: "PUT", body, headers });
        await res.body?.cancel().catch(() => {});
      }
      return true;
    } finally {
      await handle.close();
      await this.clear();
    }
  }

  /** One of the app's, there for as long as `use` takes. */
  async lend<T>(
    { pull, name, size, sha256 }: VisitUploadCommand["file"],
    over: AbortSignal,
    use: (at: string) => Promise<T>,
  ): Promise<T> {
    const { url, token, fetch } = this.paired();
    // By itself in a folder: the page is told the file's own name.
    const { at: folder } = this.newOne();
    try {
      await mkdir(folder, { mode: 0o700 });
      const abs = path.join(folder, name);
      const signal = AbortSignal.any([over, AbortSignal.timeout(APP_VISIT_FILE_MS)]);
      const address = new URL(`/api/machines/pulls/${pull}`, url).href;
      await pullFile({ abs, token, url: address, pullId: pull, size, sha256, fetch, signal });
      return await use(abs);
    } finally {
      await this.gone(folder);
    }
  }

  private paired(): VisitServer {
    if (!this.server) throw new RunnerError("unsupported", "This computer's runner moves no files for apps.");
    return this.server;
  }
}
