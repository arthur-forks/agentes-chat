/**
 * An app's program in Node, as the App sandbox runs it in workerd: `POST` takes `{ program, request }`, the modules of
 * `AppCall.program` and what a call hands the runtime part, and gives back its reply.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";

// Each program has a thread of its own, since the runtime part changes what is global.
const RUN = `
const { workerData: { main, request }, parentPort } = require("node:worker_threads");
import(main).then(async ({ default: app }) => {
  const headers = { "x-agentes-ticket": "node" };
  const answer = await app.fetch(new Request("http://app/", { method: "POST", headers, body: JSON.stringify(request) }));
  parentPort.postMessage(await answer.text());
  process.exit();
});
`;

createServer(async (request, response) => {
  const { program, request: call } = JSON.parse(Buffer.concat(await Array.fromAsync(request)).toString() || "{}");
  if (!program) return response.end();
  const dir = mkdtempSync(join(tmpdir(), "app-"));
  writeFileSync(join(dir, "package.json"), '{"type":"module"}');
  for (const [name, source] of Object.entries(program.modules)) writeFileSync(join(dir, name), source);
  const worker = new Worker(RUN, { eval: true, workerData: { main: join(dir, program.main), request: call } });
  worker.once("message", (reply) => response.end(reply));
  worker.once("error", (error) => response.writeHead(500).end(String(error.stack)));
}).listen(3400);
