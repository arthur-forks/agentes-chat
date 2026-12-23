/**
 * An app that asks the runtime what Node answers differently, or did (ADR 0402 §12): each key a fix of
 * `packages/app/src/fixes/`, each of its calls answered with a text. `node.test.ts` runs it in both and compares.
 */

import * as crypto from "node:crypto";
import http from "node:http";
import https from "node:https";
import { promisify } from "node:util";
import { defineApp, query, z } from "@agenteschat/app";

type Calls = Record<string, () => unknown>;

/** What each call gave, or the kind of its refusal: which code it carries is the runtime's own affair. */
async function answers(calls: Calls) {
  const said: Record<string, unknown> = {};
  for (const [name, call] of Object.entries(calls))
    said[name] = await Promise.resolve()
      .then(call)
      .catch((error) => `threw ${error.name}`);
  return said;
}

const WRITES = {
  utf8Write: "olá 😀",
  latin1Write: "olá",
  asciiWrite: "abc",
  ucs2Write: "abc",
  hexWrite: "00ff10",
  base64Write: "AP8Q",
  base64urlWrite: "AP8Q",
};
/** Each write method with every list of arguments a library has given it. */
function writes(): Calls {
  const calls: Calls = {};
  for (const [method, text] of Object.entries(WRITES))
    for (const args of [[], [0], [3], [15], [16], [3, 2], [0, 16], [undefined, 4], [3, undefined], [17], [-1]])
      calls[`${method}(${args.map(String)})`] = () => {
        const buffer = Buffer.alloc(16) as unknown as Buffer & Record<string, (...args: unknown[]) => number>;
        const written = buffer[method]?.(text, ...args);
        return `${written} ${buffer.toString("hex")}`;
      };
  // As protobufjs writes a text of 40 characters or more.
  calls.long = () => {
    const buffer = Buffer.alloc(64) as Buffer & { utf8Write(text: string, offset: number): number };
    return `${buffer.utf8Write("a".repeat(50), 8)} ${buffer.toString("latin1", 7, 60)}`;
  };
  return calls;
}

function keyPairs(): Calls {
  const generate = promisify(crypto.generateKeyPair) as (type: string, options?: object) => Promise<object>;
  const seen = (pair: object) =>
    Object.entries(pair).map(
      ([name, key]) => `${name} ${typeof key === "string" ? key.split("\n")[0] : key.asymmetricKeyType}`,
    );
  const pem = {
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  };
  return {
    promised: async () => seen(await generate("x25519")),
    "promised, with options": async () => seen(await generate("ed25519", pem)),
    "promised, of a kind there isn't": () => generate("made-up"),
    "with a callback": () =>
      new Promise((done, failed) =>
        crypto.generateKeyPair("ed25519", {}, (error, publicKey, privateKey) =>
          error ? failed(error) : done(seen({ publicKey, privateKey })),
        ),
      ),
    "at once": () => seen(crypto.generateKeyPairSync("x25519")),
  };
}

/** The answer's own headers, not those of the connection it came on. */
const own = (name: string) => !/^(connection|date|keep-alive|transfer-encoding|content-length)$/i.test(name);
const pairs = ({ rawHeaders }: http.IncomingMessage) =>
  Array.from(
    { length: rawHeaders.length / 2 },
    (_, i) => rawHeaders.slice(i * 2, i * 2 + 2) as [string, string],
  ).filter(([name]) => own(name));

/** Calls of `node:http` to `service`, which answers `/cookies`, `/once` and `/none`. */
function requests(service: string): Record<"raw-headers" | "set-cookie", Calls> {
  const got = <T>(path: string, read: (answer: http.IncomingMessage, request: http.ClientRequest) => T) =>
    new Promise<T>((done, failed) => {
      const request = http.get(`${service}${path}`, (answer) => {
        done(read(answer, request));
        answer.resume();
      });
      request.on("error", failed);
    });
  return {
    "raw-headers": {
      // What the fix can't give back is each name as it was written, and their order.
      "every header": () =>
        got("/once", (answer) =>
          pairs(answer)
            .map(([name, value]) => `${name.toLowerCase()}: ${value}`)
            .sort(),
        ),
      "every cookie": () =>
        got("/cookies", (answer) =>
          pairs(answer)
            .filter(([name]) => /^set-cookie$/i.test(name))
            .map(([, value]) => value),
        ),
      none: () => got("/none", (answer) => [answer.statusCode, pairs(answer)]),
      "the same list on the request": () =>
        got(
          "/once",
          (answer, request) =>
            (request as unknown as { res: http.IncomingMessage }).res.rawHeaders === answer.rawHeaders,
        ),
      "heard first by a listener put before": () =>
        new Promise((done) => {
          const request = http.get(`${service}/once`);
          request.prependListener("response", (answer) => {
            answer.resume();
            done(pairs(answer).length);
          });
        }),
      "a request with a body": () =>
        new Promise((done, failed) => {
          const request = http.request(`${service}/echo`, { method: "POST" }, async (answer) => {
            let text = "";
            for await (const chunk of answer) text += chunk;
            done([text, pairs(answer).length > 0]);
          });
          request.on("error", failed).end("a body");
        }),
    },
    "set-cookie": {
      "two, one with a comma in it": () => got("/cookies", ({ headers }) => headers["set-cookie"]),
      "in the distinct ones": () => got("/cookies", ({ headersDistinct }) => headersDistinct["set-cookie"]),
      one: () => got("/once", ({ headers }) => headers["set-cookie"]),
      none: () => got("/none", ({ headers }) => String(headers["set-cookie"])),
      "another, sent twice": () => got("/cookies", ({ headers }) => headers["x-sent-twice"]),
      "events, in order": () =>
        new Promise((done) => {
          const seen: string[] = [];
          const request = http.get(`${service}/cookies`);
          request.once("response", (answer) => {
            seen.push("response");
            answer.on("end", () => seen.push("end")).resume();
          });
          request.on("close", () =>
            done([...seen, request.emit("unheard"), request.on("heard", () => {}).emit("heard")]),
          );
        }),
      "an address nobody answers at": () =>
        new Promise((done) => http.get("http://127.0.0.1:9/").on("error", () => done("an error event"))),
      "https, of the same class": () => {
        const request = https.request("https://127.0.0.1:9/").on("error", () => {});
        request.destroy();
        return request instanceof http.ClientRequest;
      },
    },
  };
}

export default defineApp({
  name: "Calls",
  description: "Calls of Node's modules",
  language: "en",
  tools: {
    ask: query({ description: "Makes them", input: z.object({ service: z.string() }) }, async (_ctx, { service }) => {
      const { "raw-headers": raw, "set-cookie": cookies } = requests(service);
      return {
        "buffer-write": await answers(writes()),
        "generate-key-pair": await answers(keyPairs()),
        "raw-headers": await answers(raw),
        "set-cookie": await answers(cookies),
        "the build": await answers({ "import.meta.url": () => typeof import.meta.url }),
      };
    }),
  },
});
