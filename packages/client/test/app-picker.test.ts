import { expect, test } from "bun:test";
import type { WorkspaceAppAddedFile } from "../src/api/types";
import type { PartUploadOptions } from "../src/api/upload";
import { AppPicks } from "../src/lib/app-picker";

const file = (name: string, size = 3) => new File([new Uint8Array(size)], name);
const settle = () => new Promise((done) => setTimeout(done));

/** An app that takes files: `log` says what happened to each, in order. */
function world({
  most = 10,
  fail,
}: {
  most?: number;
  fail?: (name: string, when: "sending" | "adding") => boolean;
} = {}) {
  const log: string[] = [];
  const ended: (string[] | null)[] = [];
  const stopped: string[] = [];
  const send = async ({ name, size }: File, options: PartUploadOptions): Promise<WorkspaceAppAddedFile> => {
    options.signal?.addEventListener("abort", () => stopped.push(name));
    log.push(`begin ${name}`);
    await settle();
    await options.onceBegun?.();
    log.push(`send ${name}`);
    await settle();
    if (fail?.(name, "sending")) throw new Error("cut");
    await options.onceSent?.();
    if (fail?.(name, "adding")) throw new Error("full");
    log.push(`add ${name}`);
    return { path: `in/${name}`, name, type: "text/plain", size };
  };
  const picks = new AppPicks(send, most, 100, (files) => ended.push(files?.map(({ path }) => path) ?? null));
  return { picks, log, ended, stopped, states: () => picks.read().items.map(({ status }) => status) };
}

test("what is too large, or one too many, stays out and is said", () => {
  const { picks } = world({ most: 2 });
  picks.choose([file("a"), file("film", 101), file("b"), file("c")]);
  expect(picks.read().items.map((one) => one.file.name)).toEqual(["a", "b"]);
  expect(picks.read().refused).toEqual({ larger: ["film"], more: true });
  picks.remove(1);
  expect(picks.read().refused).toEqual({ larger: [], more: false });
});

test("the server takes all of them as the person says so, and all are sent before the app has any", async () => {
  const { picks, log, ended } = world();
  picks.choose([file("a"), file("b")]);
  await settle();
  expect(log).toEqual([]);
  picks.start();
  for (let i = 0; i < 5; i++) await settle();
  expect(log).toEqual(["begin a", "begin b", "send a", "send b", "add a", "add b"]);
  expect(ended).toEqual([["in/a", "in/b"]]);
});

test("a Cancel on the way leaves the app nothing, and tells the page so once", async () => {
  const { picks, log, ended, stopped } = world();
  picks.choose([file("a"), file("b")]);
  picks.start();
  await settle();
  picks.cancel();
  picks.cancel();
  await settle();
  await settle();
  expect(log.filter((line) => line.startsWith("add"))).toEqual([]);
  expect(stopped).toEqual(["a", "b"]);
  expect(ended).toEqual([null]);
});

test("one taken out as it waits for its turn is stopped, and holds nobody", async () => {
  const { picks, log, ended, stopped } = world();
  picks.choose([file("a"), file("b")]);
  picks.start();
  await settle();
  picks.remove(2);
  for (let i = 0; i < 5; i++) await settle();
  expect(stopped).toEqual(["b"]);
  expect(log).toEqual(["begin a", "begin b", "send a", "add a"]);
  expect(ended).toEqual([["in/a"]]);
});

test("one that fails holds the others until it is tried again or taken out", async () => {
  let down = true;
  const { picks, log, ended, states } = world({ fail: (name, when) => down && name === "b" && when === "sending" });
  picks.choose([file("a"), file("b"), file("c")]);
  picks.start();
  for (let i = 0; i < 5; i++) await settle();
  expect(states()).toEqual(["sent", "failed", "sent"]);
  expect(ended).toEqual([]);
  down = false;
  picks.start();
  for (let i = 0; i < 5; i++) await settle();
  expect(log.filter((line) => line.startsWith("add"))).toHaveLength(3);
  expect(ended).toEqual([["in/a", "in/b", "in/c"]]);
});

test("where one fails at the very end, a Cancel tells the page of the ones its app has", async () => {
  const { picks, ended, states } = world({ fail: (name, when) => name === "b" && when === "adding" });
  picks.choose([file("a"), file("b")]);
  picks.start();
  for (let i = 0; i < 5; i++) await settle();
  expect(states()).toEqual(["added", "failed"]);
  picks.cancel();
  expect(ended).toEqual([["in/a"]]);
});
