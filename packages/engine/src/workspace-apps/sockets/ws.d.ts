/** What is used here of Bun's own `ws`, which stands in for the npm package of that name and brings no types. */
declare module "ws" {
  import type { IncomingMessage } from "node:http";

  export default class WebSocket {
    constructor(
      url: string,
      protocols: string[],
      options: {
        headers: Record<string, string>;
        maxPayload: number;
        perMessageDeflate: false;
        followRedirects: false;
      },
    );
    binaryType: "nodebuffer";
    readonly protocol: string;
    readonly readyState: 0 | 1 | 2 | 3;
    send(message: string | Uint8Array): void;
    close(code?: number, reason?: string): void;
    on(event: "open", listener: () => void): this;
    on(event: "message", listener: (message: Buffer, isBinary: boolean) => void): this;
    on(event: "ping" | "pong", listener: (data: Buffer) => void): this;
    on(event: "close", listener: (code: number, reason: Buffer) => void): this;
    on(event: "error", listener: (error: Error & { code?: string }) => void): this;
    on(event: "unexpected-response", listener: (request: unknown, response: IncomingMessage) => void): this;
  }
}
