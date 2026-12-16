// The gap: `generateKeyPair(type, callback)`, with the options left out, throws in the Workers runtime ("The
// "callback" argument must be of type function"), so `promisify(generateKeyPair)("x25519")` rejects where Node
// answers with the two keys.
// The probe generates no key: a made-up key type is refused before any work is done. Node refuses the type; a
// runtime with the gap refuses the callback first.
// What it reaches: the promisified call, through `promisify.custom`. A direct `generateKeyPair(type, callback)`
// cannot be reached from here, because a module's exports cannot be replaced.
// Upstream: a difference from Node in workerd's node:crypto, to be reported there.
import { generateKeyPair } from "node:crypto";
import { promisify } from "node:util";
import { acted as record } from "./acted";
export let acted = false;
record["generate-key-pair"] = false;
try { (generateKeyPair as (type: string, callback: () => void) => void)("\u0000probe", () => {}); } catch (refusal) {
  if ((refusal as { code?: string }).code === "ERR_INVALID_ARG_TYPE" && !(promisify.custom in generateKeyPair)) {
    acted = true;
    record["generate-key-pair"] = true;
    Object.defineProperty(generateKeyPair, promisify.custom, { configurable: true, value: (type: string, options?: object) => new Promise((ok, no) => {
      (generateKeyPair as Function)(type, options, (err: Error | null, publicKey: unknown, privateKey: unknown) => (err ? no(err) : ok({ publicKey, privateKey })));
    }) });
  }
}
