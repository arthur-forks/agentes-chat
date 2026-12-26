/** Files between a Visit's computer and its app (ADR 0411 §11), with a stand-in for that computer. */
import { afterAll, afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { APP_FILE_BYTES, type VisitCommand } from "@agenteschat/adapters";
import { eq, schema } from "@agenteschat/db";
import { PLATFORM_URL } from "../../app/src/sql";
import { takeVisitPart } from "../src/index";
import { executionsSandbox } from "./executions-app";
import { addComputer, SHOP, type StandIn, standInComputer, visiting, visitsApp } from "./visits-app";

setDefaultTimeout(60_000);

const sandbox = executionsSandbox();
let app: Awaited<ReturnType<typeof visitsApp>>;
let computer: StandIn;
const open = async () => {
  computer = standInComputer();
  app = await visitsApp(sandbox, { computer });
  return app;
};
afterEach(() => app?.close());
afterAll(() => sandbox.close());

const PDF = "%PDF-1.7 an invoice";
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const files = schema.workspaceAppStoredFiles;
const rows = () => app.f.db.select().from(files).where(eq(files.appId, app.app.id)).orderBy(files.path);
const live = async () => (await rows()).filter(({ state }) => state === "live");
/** Nothing of it is on its way, or left on the computer. */
const nothingLeft = async () => {
  expect((await rows()).filter(({ state }) => state === "writing")).toEqual([]);
  expect(computer.waiting.size).toBe(0);
};
const makes = (does: (command: VisitCommand) => ReturnType<StandIn["makes"]>) => {
  computer.does = (command) =>
    ["download", "screenshot", "pdf"].includes(command.verb) ? does(command) : { value: null };
};

describe("a file that a page gives", () => {
  test("a download, a picture and a printed page each become a file of the app's", async () => {
    await open();
    makes(({ verb }) =>
      verb === "download"
        ? computer.makes("nota fiscal.pdf", PDF)
        : verb === "pdf"
          ? computer.makes("page.pdf", PDF)
          : computer.makes("page.png", PNG),
    );
    const id = await app.start("work", {
      steps: [
        {
          do: [
            ["open"],
            ["download", { role: "link", name: "Invoice" }, { path: "invoices/may.pdf", timeout: "2 minutes" }],
            ["download", { url: `https://${SHOP}/invoice?client=Ana` }],
            ["screenshot"],
            ["pdf", { path: "printed.pdf" }],
          ],
        },
      ],
    });
    await app.settle();
    const [said] = (await app.row(id)).result as Record<string, unknown>[][];
    const pdf = { type: "application/pdf", size: PDF.length, sha256: expect.stringMatching(/^[0-9a-f]{64}$/) };
    expect(said).toEqual([
      null as never,
      { path: "invoices/may.pdf", name: "may.pdf", ...pdf },
      { path: `visits/${id}/nota fiscal.pdf`, name: "nota fiscal.pdf", ...pdf },
      {
        ...{ path: `visits/${id}/page.png`, name: "page.png", type: "image/png", size: PNG.length },
        ...{ width: 1, height: 1, sha256: expect.any(String) },
      },
      { path: "printed.pdf", name: "printed.pdf", ...pdf },
    ]);
    const most = APP_FILE_BYTES;
    expect(computer.commands).toEqual([
      { verb: "download", from: { role: "link", name: "Invoice" }, most, timeoutMs: 120_000 },
      { verb: "download", from: { url: `https://${SHOP}/invoice?client=Ana` }, most },
      { verb: "screenshot", most },
      { verb: "pdf", most },
    ]);
    const logs = await app.f.db.select().from(schema.workspaceAppExecutionLogs);
    const lines = logs.flatMap(({ visits }) => visits ?? []).map(({ verb, target }) => [verb, target]);
    expect(lines).toEqual([
      ...[
        ["open", "shop"],
        ["download", 'link "Invoice"'],
        ["download", SHOP],
      ],
      ...[
        ["screenshot", undefined],
        ["pdf", undefined],
      ],
    ]);
    await nothingLeft();
  });

  test("one of many parts, and an empty one, arrive as they are", async () => {
    await open();
    const large = new Uint8Array(20 * 1024 * 1024).map((_, i) => i % 251);
    let n = 0;
    makes(() => (n++ === 0 ? computer.makes("large.bin", large) : computer.makes("empty.csv", "")));
    const [said] = await app.visit({ do: [["open"], ["download", "a"], ["download", "a"]] });
    const sha256 = new Bun.CryptoHasher("sha256").update(large).digest("hex");
    expect(said).toMatchObject([null, { size: large.byteLength, sha256 }, { name: "empty.csv", size: 0 }]);
    await nothingLeft();
  });

  test("a Step that is tried again keeps it once, and what it did after it is done again", async () => {
    await open();
    makes(() => computer.makes("may.pdf", PDF));
    const steps = [
      {
        do: [["open"], ["download", "a"], ["download", "a"], ["pdf", { path: "one.pdf" }], ["click", "#paid"]],
        fails: crypto.randomUUID(),
      },
    ];
    const id = await app.start("work", { steps });
    await app.settle();
    app.later(60_000);
    await app.settle();
    const [said] = (await app.row(id)).result as unknown[][];
    const verbs = computer.commands.map(({ verb }) => verb);
    expect(verbs).toEqual(["download", "download", "pdf", "click", "click"]);
    const paths = (await live()).map(({ path }) => path);
    expect(paths).toEqual([
      "one.pdf",
      expect.stringMatching(/\/may \(2\)\.pdf$/),
      expect.stringMatching(/\/may\.pdf$/),
    ]);
    expect(said).toMatchObject([null, { path: paths[2] }, { path: paths[1] }, { path: "one.pdf" }, null]);
  });

  test("one too large, or with no room, is refused before any of it moves", async () => {
    await open();
    computer.does = ({ verb }) =>
      verb === "download" ? { refused: { code: "message_too_large", what: "all.zip" } } : { value: null };
    const [said] = await app.visit({ do: [["open"], ["download", "a"]] });
    expect(said).toEqual([
      null,
      { code: "message_too_large", what: "a file is at most 256.0 MB here", retryable: false },
    ]);
    expect(computer.sent).toEqual([]);
    // A computer that says so of none, and offers one that is.
    makes(() => ({ value: { file: crypto.randomUUID(), name: "all.zip", size: APP_FILE_BYTES + 1 } }));
    expect((await app.visit({ do: [["open"], ["download", "a"]] }))[0]?.[1]).toMatchObject({
      code: "message_too_large",
    });
    // The app wrote all it may today.
    makes(() => computer.makes("may.pdf", PDF));
    await app.f.db.insert(schema.workspaceAppStoredHours).values({
      ...{ appId: app.app.id, orgId: app.f.org.id, bytes: 20 * 1024 ** 3, platformBytes: 0 },
      hour: new Date(Math.floor(app.now().getTime() / 3_600_000) * 3_600_000),
    });
    expect((await app.visit({ do: [["open"], ["download", "a"]] }))[0]?.[1]).toMatchObject({ code: "rate_limited" });
    // Told to let go of it, with nowhere to send it.
    expect(computer.sent.every(({ to }) => to === undefined)).toBe(true);
    expect(await live()).toEqual([]);
    await nothingLeft();
  });

  test("what a computer says of a file is weighed: a size that is none gives the app no more to write", async () => {
    await open();
    const none = { code: "unreachable", reason: "computer", retryable: false };
    const id = crypto.randomUUID();
    for (const value of [
      { file: id, name: "a.pdf", size: -(20 * 1024 ** 3) },
      { file: id, name: "a.pdf", size: 1.5 },
      { file: "../a.pdf", name: "a.pdf", size: 3 },
      { file: id, name: 7, size: 3 },
      null,
      "a.pdf",
    ]) {
      makes(() => ({ value }) as never);
      expect((await app.visit({ do: [["open"], ["download", "a"]] }))[0]?.[1]).toEqual(none);
    }
    expect(await app.f.db.select().from(schema.workspaceAppStoredHours)).toEqual([]);
    await nothingLeft();
  });

  test("a computer that breaks off, or sends less, leaves no file", async () => {
    await open();
    makes(() => computer.makes("may.pdf", PDF));
    computer.sends = async () => ({ sent: false });
    const lost = { code: "unreachable", reason: "computer", retryable: false };
    expect((await app.visit({ do: [["open"], ["download", "a", { path: "may.pdf" }]] }))[0]?.[1]).toEqual(lost);
    computer.sends = async () => {
      throw new Error("the socket closed");
    };
    expect((await app.visit({ do: [["open"], ["download", "a"]] }))[0]?.[1]).toEqual(lost);
    // Says that it did, and sent nothing.
    computer.sends = async () => ({ sent: true });
    expect((await app.visit({ do: [["open"], ["download", "a"]] }))[0]?.[1]).not.toHaveProperty("path");
    expect(await live()).toEqual([]);
    await nothingLeft();
  });

  test("what a path may not be is told to the code, and nothing is asked of the page", async () => {
    await open();
    const [said] = await app.visit({
      do: [["open"], ["download", "a", { path: "../x" }], ["pdf", { path: "" }], ["download", { url: 7 }]],
    });
    expect(said).toEqual([
      null,
      { error: expect.stringContaining('".."') },
      { error: expect.stringContaining("not an empty one") },
      { error: expect.stringContaining("download takes what to press") },
    ]);
    expect(computer.commands).toEqual([]);
  });
});

describe("a computer sends what it was asked for, and nothing else", () => {
  test("not another computer, another file, a part out of its size, or once the Visit is over", async () => {
    await open();
    makes(() => computer.makes("may.pdf", PDF));
    const bytes = new TextEncoder().encode(PDF);
    const theirs = await addComputer(app.f, { name: "Another" });
    const [db, blobs] = [app.f.db, app.deps.blobs];
    const tries: string[] = [];
    const tried = async (does: () => Promise<unknown>) => {
      tries.push(
        await does().then(
          () => "taken",
          (error) => error.code,
        ),
      );
    };
    const reads = async () => bytes;
    computer.sends = async (_, { id }) => {
      await tried(() => takeVisitPart({ db, blobs }, { machineId: theirs.id, id, number: 1 }, reads));
      await tried(() => computer.put(crypto.randomUUID(), 1, bytes));
      await tried(() => computer.put(id, 2, bytes));
      await tried(() => computer.put(id, 1, bytes.slice(1)));
      // A file that a person sends, and one of the app's.
      const [row] = await db.select().from(files).where(eq(files.id, id));
      for (const state of ["writing", "live"] as const) {
        const other = crypto.randomUUID();
        await db
          .insert(files)
          .values({ ...row, id: other, path: other, blobKey: other, visitId: null, state } as never);
        await tried(() => computer.put(other, 1, bytes));
        await db.delete(files).where(eq(files.id, other));
      }
      await db.update(schema.workspaceAppVisits).set({ endedAt: new Date(), ending: "taken_back" });
      await tried(() => computer.put(id, 1, bytes));
      throw new Error("refused");
    };
    const [said] = await app.visit({ do: [["open"], ["download", "a"]] });
    const no = "upload.not_found";
    expect(tries).toEqual([no, no, "upload.no_such_part", "upload.part_size", no, no, no]);
    expect(said?.[1]).toEqual({ code: "visit_expired", reason: "taken_back", retryable: false });
    expect(await live()).toEqual([]);
  });

  test("the app's code can't send a command that the server alone makes", async () => {
    const own = visiting();
    computer = standInComputer();
    app = await visitsApp(sandbox, {
      computer,
      files: {
        ...own,
        "index.ts": own["index.ts"].replace(
          "return visit[verb](...args);",
          `if (verb !== "raw") return visit[verb](...args);
            const asked = { method: "POST", body: JSON.stringify({ visit: kept, command: args[0] }) };
            return (await fetch("${PLATFORM_URL}/visits/do", asked)).status;`,
        ),
      },
    });
    const file = { pull: crypto.randomUUID(), name: "a.pdf", size: 3, sha256: "a".repeat(64) };
    const [said] = await app.visit({
      do: [
        ...[["open"], ["keep"], ["raw", { verb: "text", target: "p" }]],
        ["raw", { verb: "upload", target: "#file", file }],
        ["raw", { verb: "download", from: "a", most: APP_FILE_BYTES }],
      ],
    });
    expect(said?.slice(2)).toEqual([200, 400, 400] as never);
    expect(computer.commands.map(({ verb }) => verb)).toEqual(["text"]);
  });
});

describe("a file of the app's that a page is given", () => {
  test("its computer fetches it once, by the name it has, and only that computer", async () => {
    await open();
    const { db } = app.f;
    makes(() => computer.makes("may.pdf", PDF));
    const theirs = await addComputer(app.f, { name: "Another" });
    const came: string[] = [];
    const again: string[] = [];
    const before = computer.does;
    computer.does = async (command, visit) => {
      if (command.verb !== "upload") return before(command, visit);
      const { pull, ...file } = command.file;
      const [row] = await db.select().from(schema.machineFilePulls).where(eq(schema.machineFilePulls.id, pull));
      expect(row?.machineId).not.toBe(theirs.id);
      came.push(`${file.name} ${new TextDecoder().decode(await computer.fetches(pull))}`);
      again.push(
        await computer.fetches(pull).then(
          () => "came",
          (error) => error.code,
        ),
      );
      return { value: null };
    };
    const [said] = await app.visit({
      do: [
        ...[["open"], ["download", "a", { path: "2026/may: 1.pdf" }]],
        ...[
          ["upload", { role: "button", name: "Choose" }, "2026/may: 1.pdf"],
          ["upload", "#file", "none.pdf"],
        ],
      ],
    });
    expect(came).toEqual([`may_ 1.pdf ${PDF}`]);
    expect(again).toEqual(["pull.not_found"]);
    expect(said?.slice(2)).toEqual([null, { code: "ENOENT" }]);
    expect(await db.$count(schema.machineFilePulls)).toBe(0);
  });

  test("one larger than a file from a page may be is refused before the computer hears of it", async () => {
    await open();
    makes(() => computer.makes("may.pdf", PDF));
    await app.visit({ do: [["open"], ["download", "a", { path: "all.zip" }]] });
    // As `ctx.files.pack` makes one.
    await app.f.db.update(schema.workspaceAppStoredFiles).set({ size: APP_FILE_BYTES + 1 });
    const [said] = await app.visit({ do: [["open"], ["upload", "#file", "all.zip"]] });
    expect(said?.[1]).toEqual({ code: "message_too_large", what: "a file is at most 256.0 MB here", retryable: false });
    expect(computer.commands.filter(({ verb }) => verb === "upload")).toEqual([]);
    expect(await app.f.db.$count(schema.machineFilePulls)).toBe(0);
  });

  test("one that no field takes is told by the field", async () => {
    await open();
    computer.does = ({ verb }) =>
      verb === "upload"
        ? { refused: { code: "invalid_input", what: "#go", reason: "not_a_file_field" } }
        : verb === "screenshot"
          ? computer.makes("page.png", PNG)
          : { value: null };
    const [said] = await app.visit({ do: [["open"], ["screenshot", { path: "a.png" }], ["upload", "#go", "a.png"]] });
    expect(said?.[2]).toEqual({ error: "#go is no field that takes a file" });
    expect(await app.f.db.$count(schema.machineFilePulls)).toBe(0);
  });
});
