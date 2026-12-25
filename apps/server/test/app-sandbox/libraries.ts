/**
 * Real libraries from the public npm registry, each in an app of its own (ADR 0402 §12): installed and built by the App
 * sandbox, then asked something there and in Node, which has to answer the same. For a hand to run, before a server
 * release that upgrades workerd: `scripts/app-sandbox-test.sh libraries 2g`, with the names of some to run no others.
 *
 * What they talk to is a stand-in here, which the App sandbox's meet through the server's way out for an app (ADR 0408
 * §4), at a name this script alone resolves. Neither place reaches anything else.
 */
import { request as httpRequest, type RequestOptions } from "node:http";
import type { request as httpsRequest } from "node:https";
import { createMemoryRateLimiter } from "@agenteschat/adapters";
import { type AppAnswer, createAppSandbox } from "@agenteschat/adapters/app-sandbox";
import { placesInSource } from "@agenteschat/adapters/app-sandbox/build/source-map";
import { schema } from "@agenteschat/db";
import { accountsAsked, createAppOutbound } from "@agenteschat/engine";
import { source } from "../../../../packages/adapters/test/app-build-contract";
import { setup } from "../../../../packages/engine/test/fixtures";
import { inNode, inSandbox } from "./beside-node";
import { SEEN_PORT, type Seen } from "./limits-service";

interface Library {
  packages: Record<string, string>;
  imports: string;
  /** The body of the app's one tool, which may use `service`, the stand-in's address. */
  code: string;
}

const LIBRARIES: Record<string, Library> = {
  // The unofficial WhatsApp client: keys, a message long enough to be written another way, and a client that never connects.
  whatsapp: {
    packages: { "zapo-js": "1.14.0" },
    imports: `import { createStore, WaClient } from "zapo-js";
import { X25519 } from "zapo-js/crypto";
import { proto } from "zapo-js/proto";`,
    code: `const [one, two] = [await X25519.generateKeyPair(), await X25519.generateKeyPair()];
      const [here, there] = [await X25519.scalarMult(one.privKey, two.pubKey), await X25519.scalarMult(two.privKey, one.pubKey)];
      const text = "Olá, segue o extrato do mês. ".repeat(20);
      const message = proto.Message.decode(proto.Message.encode({ conversation: text }).finish());
      const client = new WaClient({ store: createStore({}), sessionId: "one" } as never);
      return { agree: Buffer.from(here).equals(Buffer.from(there)), kept: message.conversation === text, connected: client.getState().connected };`,
  },
  // One API of a large client, by its own package and by its place in the whole.
  drive: {
    packages: { "@googleapis/drive": "28.0.0" },
    imports: `import { drive } from "@googleapis/drive";\nimport { Readable } from "node:stream";`,
    code: `const files = drive({ version: "v3", rootUrl: service + "/", auth: "a-key" }).files;
      const page = await files.list({ q: "'a-folder' in parents" });
      const file = await files.get({ fileId: "1", alt: "media" }, { responseType: "stream" });
      let bytes = 0;
      for await (const chunk of file.data) bytes += chunk.length;
      const missing = await files.get({ fileId: "missing" }).catch((error) => [error.status, error.message]);
      const sent = await files.create({ requestBody: { name: "a.txt" }, media: { mimeType: "text/plain", body: Readable.from(["one ", "two"]) } });
      return { list: page.data, bytes, missing, sent: sent.data };`,
  },
  "drive-in-the-whole": {
    packages: { googleapis: "191.0.0" },
    imports: `import { drive_v3 } from "googleapis/build/src/apis/drive/v3";`,
    code: `const page = await new drive_v3.Drive({ rootUrl: service + "/", auth: "a-key" }).files.list({});
      return page.data;`,
  },
  "the-whole": {
    packages: { googleapis: "191.0.0" },
    imports: `import { google } from "googleapis";`,
    code: `return typeof google.drive;`,
  },
  s3: {
    packages: { "@aws-sdk/client-s3": "3.1196.0" },
    imports: `import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";`,
    code: `const client = new S3Client({ endpoint: service + "/s3", region: "us-east-1", forcePathStyle: true, credentials: { accessKeyId: "a", secretAccessKey: "b" } });
      const sent = await client.send(new PutObjectCommand({ Bucket: "files", Key: "a.txt", Body: "text ".repeat(100) }));
      const got = await client.send(new GetObjectCommand({ Bucket: "files", Key: "a.txt" }));
      return { sent: sent.ETag, got: await got.Body?.transformToString() };`,
  },
  axios: {
    packages: { axios: "1.23.0" },
    imports: `import axios from "axios";`,
    code: `const missing = await axios.get(service + "/missing").catch((error) => error.response.status);
      return [(await axios.get(service + "/json")).data, (await axios.post(service + "/echo", { a: 1 })).data, missing];`,
  },
  "axios-http": {
    packages: { axios: "1.23.0" },
    imports: `import axios from "axios";`,
    code: `return (await axios.get(service + "/json", { adapter: "http" })).data;`,
  },
  ky: {
    packages: { ky: "2.3.0" },
    imports: `import ky from "ky";`,
    code: `return [await ky(service + "/json").json(), await ky.post(service + "/echo", { json: { a: 1 } }).json()];`,
  },
  ofetch: {
    packages: { ofetch: "1.5.1" },
    imports: `import { ofetch } from "ofetch";`,
    code: `return [await ofetch(service + "/json"), await ofetch(service + "/echo", { method: "POST", body: { a: 1 } })];`,
  },
  got: {
    packages: { got: "16.3.2" },
    imports: `import got from "got";`,
    code: `return got(service + "/json").json();`,
  },
  undici: {
    packages: { undici: "8.14.1" },
    imports: `import { request } from "undici";`,
    code: `return (await request(service + "/json")).body.json();`,
  },
  "form-data": {
    packages: { "form-data": "4.0.7", "node-fetch": "3.3.2" },
    imports: `import FormData from "form-data";\nimport fetch from "node-fetch";`,
    code: `const form = new FormData();
      form.append("a", "1");
      form.append("file", Buffer.from("text"), "a.txt");
      const answer = await fetch(service + "/form", { method: "POST", body: form, headers: form.getHeaders() });
      return answer.json();`,
  },
  "form-data-axios": {
    packages: { "form-data": "4.0.7", axios: "1.23.0" },
    imports: `import axios from "axios";\nimport FormData from "form-data";`,
    code: `const form = new FormData();
      form.append("a", "1");
      form.append("file", Buffer.from("text"), "a.txt");
      return (await axios.post(service + "/form", form, { headers: form.getHeaders() })).data;`,
  },
  openai: {
    packages: { openai: "7.82.1" },
    imports: `import OpenAI from "openai";`,
    code: `const client = new OpenAI({ apiKey: "a", baseURL: service + "/openai" });
      let text = "";
      for await (const chunk of await client.chat.completions.create({ model: "a", stream: true, messages: [{ role: "user", content: "a" }] }))
        text += chunk.choices[0]?.delta.content ?? "";
      return text;`,
  },
  "pdf-lib": {
    packages: { "pdf-lib": "1.17.1" },
    imports: `import { PDFDocument, StandardFonts } from "pdf-lib";`,
    code: `const made = await PDFDocument.create();
      made.addPage().drawText("text", { font: await made.embedFont(StandardFonts.Helvetica) });
      return (await PDFDocument.load(await made.save())).getPageCount();`,
  },
  exceljs: {
    packages: { exceljs: "4.4.0" },
    imports: `import ExcelJS from "exceljs";`,
    code: `const made = new ExcelJS.Workbook();
      made.addWorksheet("One").addRow(["a", 2]);
      const read = new ExcelJS.Workbook();
      await read.xlsx.load(await made.xlsx.writeBuffer());
      return read.getWorksheet("One")?.getRow(1).getCell(2).value;`,
  },
  cheerio: {
    packages: { cheerio: "1.2.0" },
    imports: `import { load } from "cheerio";`,
    code: `return load("<ul><li>one</li><li>two</li></ul>")("li").last().text();`,
  },
  // It writes a function for each schema, and the runtime makes none from a text.
  ajv: {
    packages: { ajv: "8.20.0" },
    imports: `import { Ajv } from "ajv";`,
    code: `return new Ajv().compile({ type: "object", required: ["a"] })({ a: 1 });`,
  },
  ws: {
    packages: { ws: "8.23.4" },
    imports: `// @ts-ignore: it brings no types\nimport WebSocket from "ws";`,
    code: `return new Promise((done, failed) => {
        const socket = new WebSocket(service.replace("http", "ws") + "/socket");
        socket.on("error", failed);
        socket.on("message", (data: Buffer) => { done(data.toString()); socket.close(); });
      });`,
  },
  sharp: { packages: { sharp: "0.35.6" }, imports: `import sharp from "sharp";`, code: `return typeof sharp;` },
  pg: {
    packages: { pg: "8.23.1" },
    imports: `// @ts-ignore: it brings no types\nimport pg from "pg";`,
    code: `const { hostname, port } = new URL(service);
      const client = new pg.Client({ host: hostname, port: Number(port), connectionTimeoutMillis: 1000 });
      return client.connect().then(() => "connected", (error: Error) => { throw error; });`,
  },
};

const objects = new Map<string, ArrayBuffer>();
const FILES = { files: [{ id: "1", name: "a.txt", mimeType: "text/plain" }], nextPageToken: "2" };
const chunk = (content: string) => `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content } }] })}\n\n`;
const service = Bun.serve({
  hostname: "0.0.0.0",
  port: 0,
  async fetch(request, server) {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === "/json") return Response.json({ ok: true }, { headers: { "x-made-up": "yes" } });
    if (pathname === "/echo") return Response.json(await request.json());
    if (pathname === "/form") {
      const file = (await request.formData()).get("file");
      return Response.json(file instanceof File ? [file.name, await file.text()] : ["no file", file]);
    }
    if (pathname === "/openai/chat/completions")
      return new Response(`${chunk("one ")}${chunk("two")}data: [DONE]\n\n`, {
        headers: { "content-type": "text/event-stream" },
      });
    if (pathname === "/socket") return server.upgrade(request) ? undefined : new Response(null, { status: 426 });
    if (pathname.startsWith("/s3/")) {
      if (request.method !== "PUT") return new Response(objects.get(pathname));
      objects.set(pathname, await request.arrayBuffer());
      return new Response(null, { headers: { etag: '"an-etag"' } });
    }
    if (pathname === "/drive/v3/files") return Response.json(FILES);
    if (pathname === "/upload/drive/v3/files") {
      const text = await request.text();
      return Response.json({ id: "2", isWhole: text.includes('{"name":"a.txt"}') && text.includes("one two") });
    }
    if (pathname === "/drive/v3/files/1" && searchParams.get("alt") === "media")
      return new Response("line one\n".repeat(20_000));
    return Response.json({ error: { code: 404, message: "File not found: missing." } }, { status: 404 });
  },
  websocket: { open: (socket) => void socket.send("hello"), message() {} },
});

const sandbox = createAppSandbox({
  url: process.env.APP_SANDBOX_TEST_URL as string,
  npmRegistry: "https://registry.npmjs.org",
});
const input = { service: `http://agentes:${service.port}` };

const HOST = "service.example.com";
const { db, org, owner } = await setup();
const [app] = await db
  .insert(schema.workspaceApps)
  .values({ orgId: org.id, handle: "libraries", name: "Libraries", ownerUserId: owner.id })
  .returning();
if (!app) throw new Error("No app was made");
await db.insert(schema.workspaceAppHosts).values({ orgId: org.id, appId: app.id, host: HOST, postReads: false });
const outbound = createAppOutbound({
  db,
  rateLimiter: createMemoryRateLimiter(),
  resolve: async () => [{ address: "93.184.216.34", family: 4 }],
  // The guard's connection as far as its address goes, and then to the stand-in, which has no certificate.
  request: (({ method, path, headers }: RequestOptions, onAnswer: never) =>
    httpRequest(
      { hostname: "127.0.0.1", port: service.port, method, path, headers, agent: false },
      onAnswer,
    )) as unknown as typeof httpsRequest,
});
const asking = {
  hosts: [{ host: HOST, postReads: false }],
  ...accountsAsked({ accounts: {} }, { via: "agent" }),
  readOnly: false,
  called: { kind: "tool" as const, name: "call" },
};
const outside = (request: Request) => outbound.answer({ id: app.id, orgId: org.id }, asking, request);
const MiB = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
const seen = async () => (await (await fetch(`http://app-sandbox:${SEEN_PORT}/seen`)).json()) as Seen;

/** What became of one: a line for the hand that ran it. */
async function tried(name: string, { packages, imports, code }: Library) {
  const index = `import { defineApp, query, z } from "@agenteschat/app";
${imports}
export default defineApp({ name: "One", description: "Runs", language: "en", tools: {
  run: query({ description: "Runs", input: z.object({ service: z.string() }) }, async (_ctx, { service }) => {
      ${code}
  }),
  breaks: query({ description: "Breaks", input: z.object({}) }, () => { throw new Error("On purpose"); }),
} });
`;
  const files = { "index.ts": index, "package.json": JSON.stringify({ dependencies: packages }) };
  const startedAt = performance.now();
  // Each is a workspace of its own, whose builds would else wait for one another.
  const answer = await sandbox.build({ orgId: name, appId: "app-1", files: source(files) });
  const line = { name, seconds: ((performance.now() - startedAt) / 1000).toFixed(1) };
  if (!answer.ok) return { ...line, refused: "problems" in answer ? answer.problems.map(({ text }) => text) : answer };
  const { program, replaced, maps } = answer.built;
  const broke = JSON.stringify(await inSandbox(sandbox, name, program, "breaks", {}, outside));
  const [, row, column] = /app\.js:(\d+):(\d+)/.exec(broke) ?? [];
  const mapping = performance.now();
  const [place] = placesInSource(maps.app, [{ line: Number(row), column: Number(column) }]);
  const mapped = Math.round(performance.now() - mapping);
  const wanted = index.slice(0, index.indexOf("throw new Error")).split("\n").length;
  const [here, there] = await Promise.all([
    inSandbox(sandbox, name, program, "run", { service: `https://${HOST}` }, outside),
    inNode(program, "run", input).catch((error): AppAnswer => ({ ok: false, error: error.message, logs: [] })),
  ]);
  const value = (of: AppAnswer) => JSON.stringify(of.ok ? of.value : [of.error, of.logs]);
  const isAsNode = here.ok && value(here) === value(there);
  return {
    ...line,
    packages: answer.built.packages.length,
    download: MiB(answer.built.packages.reduce((sum, { data }) => sum + data.byteLength, 0)),
    bundle: MiB((program.modules["app.js"] as string).length),
    map: MiB(maps.app.byteLength),
    /** Where the error that it throws on purpose is told to be, and where it is. */
    broke: `${place?.file}:${place?.line} (line ${wanted}), found in ${mapped} ms`,
    replaced: replaced.map((one) => one.name),
    ...(isAsNode
      ? { asNode: value(here).slice(0, 400) }
      : { here: value(here).slice(0, 900), node: value(there).slice(0, 400) }),
  };
}

const names = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(LIBRARIES);
// Two at a time, as many builds as the App sandbox has memory for.
await Promise.all(
  [0, 1].map(async () => {
    for (let name = names.shift(); name; name = names.shift())
      console.log(JSON.stringify(await tried(name, LIBRARIES[name] as Library), null, 1));
  }),
);
const { logs, largest } = await seen();
console.log(`The largest app's process holds ${MiB(largest)}.`);
for (const { msg, ...of } of logs) if (msg.includes("buil")) console.log(msg, JSON.stringify(of));
process.exit();
