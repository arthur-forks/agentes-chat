/**
 * An outside service that speaks WebSocket, on this computer: with a certificate that signs itself, met by any name that
 * a test's DNS knows, and with each thing a service may do to whoever dials it, by the path it is dialled at.
 */
import { generateKeyPairSync, sign } from "node:crypto";
import { createServer, type TLSSocket } from "node:tls";

/* A certificate, made on the spot: none is written down anywhere. */
const der = (tag: number, ...parts: Uint8Array[]) => {
  const body = Buffer.concat(parts);
  const n = body.length;
  const size = n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255];
  return Buffer.from([tag, ...size, ...body]);
};
const oid = (hex: string) => der(6, Buffer.from(hex, "hex"));
const seq = (...parts: Uint8Array[]) => der(0x30, ...parts);
export function selfSigned(...names: string[]) {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const ecdsa = seq(oid("2a8648ce3d040302"));
  const who = seq(der(0x31, seq(oid("550403"), der(0x0c, Buffer.from(names[0] ?? "")))));
  const time = (ms: number) => der(0x18, Buffer.from(new Date(ms).toISOString().replace(/[-:T]|\.\d+/g, "")));
  const itsNames = seq(oid("551d11"), der(4, seq(...names.map((name) => der(0x82, Buffer.from(name))))));
  const isItsOwn = seq(oid("551d13"), der(4, seq(der(1, Buffer.from([255])))));
  const signed = seq(
    ...[der(0xa0, der(2, Buffer.from([2]))), der(2, Buffer.from([1])), ecdsa, who],
    ...[seq(time(Date.now() - 86_400_000), time(Date.now() + 86_400_000)), who],
    ...[publicKey.export({ type: "spki", format: "der" }), der(0xa3, seq(itsNames, isItsOwn))],
  );
  const cert = seq(signed, ecdsa, der(3, Buffer.from([0]), sign("sha256", signed, privateKey)));
  const text = cert.toString("base64").replace(/.{64}/g, "$&\n");
  return {
    cert: `-----BEGIN CERTIFICATE-----\n${text}\n-----END CERTIFICATE-----\n`,
    key: privateKey.export({ type: "pkcs8", format: "pem" }) as string,
  };
}

/** The beginning of a frame of a server's. */
export function frameHead(opcode: number, bytes: number, isLast = true): Buffer {
  const first = (isLast ? 0x80 : 0) | opcode;
  if (bytes < 126) return Buffer.from([first, bytes]);
  if (bytes < 2 ** 16) return Buffer.from([first, 126, bytes >> 8, bytes & 255]);
  const head = Buffer.alloc(10);
  [head[0], head[1]] = [first, 127];
  head.writeBigUInt64BE(BigInt(bytes), 2);
  return head;
}

/** One socket as the service has it, by its bytes: so it may also do what no WebSocket server would. */
export interface Served {
  path: string;
  headers: Headers;
  socket: TLSSocket;
  /** What it was sent, whole. */
  messages: (string | Buffer)[];
  bytes: number;
  /** The close it was sent. */
  closed: { code: number | null; reason: string } | null;
  isGone: boolean;
  /** Settles once whoever dialled has all that was sent before it. */
  heard(): Promise<void>;
  send(message: string | Uint8Array): void;
  close(code?: number, reason?: string): void;
}
export interface SocketService {
  cert: string;
  port: number;
  served: Served[];
  /** Where every address on the internet is, in a test. */
  reach(): { host: string; port: number };
  stop(): void;
}

/** `upgraded`: hears of each socket as it opens. Null as its answer: `path` says what is done instead. */
export async function socketService(
  names: string[],
  upgraded: (one: Served) => void = () => {},
): Promise<SocketService> {
  const made = selfSigned(...names);
  const served: Served[] = [];
  const sockets = new Set<TLSSocket>();
  const server = createServer({ cert: made.cert, key: made.key }, (socket) => {
    sockets.add(socket);
    socket.on("error", () => {});
    socket.on("close", () => sockets.delete(socket));
    let head = Buffer.alloc(0);
    const read = (given: string | Buffer) => {
      const chunk = Buffer.from(given as Buffer);
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf("\r\n\r\n");
      if (end < 0) return;
      socket.off("data", read);
      const [first = "", ...lines] = head.subarray(0, end).toString("latin1").split("\r\n");
      const headers = new Headers();
      for (const line of lines) headers.append(line.slice(0, line.indexOf(":")), line.slice(line.indexOf(":") + 1));
      const path = first.split(" ")[1] ?? "";
      const [, status] = /^\/status\/(\d+)$/.exec(path) ?? [];
      if (path === "/silent") return;
      if (status)
        return void socket.end(
          `HTTP/1.1 ${status} No\r\nlocation: https://elsewhere.example.com/\r\ncontent-length: 5\r\n\r\nwords`,
        );
      const key = headers.get("sec-websocket-key") ?? "";
      const accept = new Bun.CryptoHasher("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
      const asked = headers.get("sec-websocket-protocol")?.split(",").at(-1)?.trim();
      const chosen = asked && path !== "/no-protocol" ? `sec-websocket-protocol: ${asked}\r\n` : "";
      const one = serve(path, headers, socket);
      served.push(one);
      const answer = `HTTP/1.1 101 Yes\r\nupgrade: websocket\r\nconnection: upgrade\r\nsec-websocket-accept: ${accept}\r\n${chosen}\r\n`;
      // In one piece with its first words, as a service may.
      if (path === "/hello") socket.write(Buffer.concat([Buffer.from(answer), frameHead(1, 5), Buffer.from("hello")]));
      else socket.write(answer);
      upgraded(one);
    };
    socket.on("data", read);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as { port: number };
  return {
    ...{ cert: made.cert, port, served },
    reach: () => ({ host: "127.0.0.1", port }),
    stop() {
      for (const socket of sockets) socket.destroy();
      server.close();
    },
  };
}

function serve(path: string, headers: Headers, socket: TLSSocket): Served {
  const pongs: (() => void)[] = [];
  const one: Served = {
    ...{ path, headers, socket, messages: [], bytes: 0, closed: null, isGone: false },
    heard: () =>
      new Promise((done) => {
        pongs.push(done);
        socket.write(frameHead(9, 0));
      }),
    send(message) {
      const bytes = Buffer.from(message as string);
      socket.write(Buffer.concat([frameHead(typeof message === "string" ? 1 : 2, bytes.length), bytes]));
    },
    close(code, reason = "") {
      const body =
        code === undefined
          ? Buffer.alloc(0)
          : Buffer.concat([Buffer.from([code >> 8, code & 255]), Buffer.from(reason)]);
      socket.write(Buffer.concat([frameHead(8, body.length), body]));
    },
  };
  let got: Buffer[] = [];
  let size = 0;
  socket.on("close", () => {
    one.isGone = true;
  });
  socket.on("data", (given) => {
    const chunk = Buffer.from(given as Buffer);
    got.push(chunk);
    size += chunk.length;
    for (;;) {
      if (size < 6) return;
      if (got.length > 1 && (got[0]?.length ?? 0) < 14) got = [Buffer.concat(got)];
      const head = got[0] as Buffer;
      const small = (head[1] as number) & 127;
      const at = small < 126 ? 2 : small === 126 ? 4 : 10;
      if (head.length < at + 4) return;
      const bytes = small < 126 ? small : small === 126 ? head.readUInt16BE(2) : Number(head.readBigUInt64BE(2));
      if (size < at + 4 + bytes) return;
      const all = Buffer.concat(got);
      const body = Buffer.from(all.subarray(at + 4, at + 4 + bytes));
      const mask = all.subarray(at, at + 4);
      for (let i = 0; i < bytes; i++) body[i] = (body[i] as number) ^ (mask[i & 3] as number);
      got = [all.subarray(at + 4 + bytes)];
      size = got[0]?.length ?? 0;
      const opcode = (all[0] as number) & 15;
      if (opcode === 8) {
        one.closed = { code: bytes >= 2 ? body.readUInt16BE(0) : null, reason: body.subarray(2).toString() };
        socket.end(Buffer.concat([frameHead(8, bytes), body]));
      } else if (opcode < 3) {
        one.bytes += bytes;
        one.messages.push(opcode === 1 ? body.toString() : body);
      } else if (opcode === 10) pongs.shift()?.();
    }
  });
  return one;
}
