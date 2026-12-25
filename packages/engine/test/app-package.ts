/** App packages as somebody may send them, for the tests of bringing one in (ADR 0403 §11). */
import { running } from "../../adapters/test/app-build-contract";
import { zip } from "../src/index";

/** Which app they say they are of. */
export const ORIGIN = "7f3c1c52-0a5e-4f0e-9a51-1b7b7c9d2e11";
export const says = (more: object = {}) =>
  JSON.stringify({
    ...{ format: "agenteschat.app", formatVersion: 1, name: "One", origin: { id: ORIGIN, version: 7 } },
    ...{ mark: null, declaration: {}, ...more },
  });
export const packed = (
  files: Record<string, string | Uint8Array> = { "index.ts": running("return 1;") },
  more?: object,
) => zip([["agentes-app.json", says(more)], ...Object.entries(files)]);

/** What a promise was refused with. */
export const refusal = (of: Promise<unknown>) =>
  of.then(
    () => {
      throw new Error("it wasn't refused");
    },
    (error) => error.code ?? String(error),
  );
