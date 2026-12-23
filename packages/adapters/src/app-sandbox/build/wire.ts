/** A line of JSON and then files, one after the other: how a build's source and what it makes cross between services. */

/** The most of the line that is read. A Declaration is 1 MiB at most, and 4,096 long paths another two. */
const HEAD_BYTES = 8 * 1024 * 1024;

export interface NamedFile {
  name: string;
  data: Uint8Array;
}
export const listed = (files: readonly NamedFile[]) => files.map(({ name, data }) => ({ name, size: data.byteLength }));

/** `head`'s line and the files' bytes. `head.files` has to be theirs (`listed`). */
export function written(head: unknown, files: readonly { data: Uint8Array }[]): Blob {
  return new Blob([`${JSON.stringify(head)}\n`, ...files.map(({ data }) => data as Uint8Array<ArrayBuffer>)]);
}

/** The same with files on a disk, read as they are sent. */
export async function* writtenFrom(head: unknown, paths: readonly string[]): AsyncGenerator<Uint8Array> {
  yield new TextEncoder().encode(`${JSON.stringify(head)}\n`);
  for (const path of paths) yield* Bun.file(path).stream();
}

/** Reads what `written` wrote, one file at a time and never more than its head says. */
export class Incoming {
  private readonly read: () => Promise<{ done: boolean; value?: Uint8Array }>;
  readonly cancel: () => Promise<void>;
  private held: Uint8Array = new Uint8Array();

  constructor(body: ReadableStream<Uint8Array>) {
    const reader = body.getReader();
    this.read = () => reader.read();
    this.cancel = () => reader.cancel().catch(() => {});
  }

  async head<T>(): Promise<T> {
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const chunk = await this.next();
      if (!chunk) throw new Error("it ended before its first line did");
      const end = chunk.indexOf(10);
      chunks.push(end < 0 ? chunk : chunk.subarray(0, end));
      size += chunk.byteLength;
      if (end >= 0) {
        this.held = chunk.subarray(end + 1);
        return JSON.parse(Buffer.concat(chunks).toString()) as T;
      }
      if (size > HEAD_BYTES) throw new Error("its first line is too long");
    }
  }

  /** The next `size` bytes, as they come. */
  async *bytes(size: number): AsyncGenerator<Uint8Array> {
    for (let left = size; left > 0; ) {
      const chunk = await this.next();
      if (!chunk) throw new Error("it ended before its last file did");
      yield chunk.subarray(0, left);
      this.held = chunk.subarray(Math.min(left, chunk.byteLength));
      left -= Math.min(left, chunk.byteLength);
    }
  }

  async whole(size: number): Promise<Uint8Array<ArrayBuffer>> {
    const all = new Uint8Array(size);
    let at = 0;
    for await (const chunk of this.bytes(size)) {
      all.set(chunk, at);
      at += chunk.byteLength;
    }
    return all;
  }

  private async next(): Promise<Uint8Array | null> {
    if (this.held.byteLength > 0) {
      const { held } = this;
      this.held = new Uint8Array();
      return held;
    }
    return (await this.read()).value ?? null;
  }
}
