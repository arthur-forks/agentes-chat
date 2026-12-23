/**
 * The gap: `generateKeyPair(type, callback)`, with its options left out, throws in the runtime ("The "callback" argument
 * must be of type function"), so `promisify(generateKeyPair)("x25519")` rejects where Node gives the two keys.
 *
 * The probe: a key type there isn't, so that no key is made. Node refuses the type; a runtime with the gap refuses the
 * callback first.
 *
 * What stays: the call with a callback and no options still throws, since a module's exports can't be replaced from
 * outside it. The way around is to give it `{}`.
 *
 * Upstream: fixed in 1.20261214.1.
 */
import { generateKeyPair } from "node:crypto";
import { promisify } from "node:util";

let refusal;
try {
  generateKeyPair("\0probe", () => {});
} catch (error) {
  refusal = error.code;
}
if (refusal === "ERR_INVALID_ARG_TYPE") {
  Object.defineProperty(generateKeyPair, promisify.custom, {
    configurable: true,
    value: (type, options) =>
      new Promise((done, failed) => {
        generateKeyPair(type, options, (error, publicKey, privateKey) =>
          error ? failed(error) : done({ publicKey, privateKey }),
        );
      }),
  });
}
