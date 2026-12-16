// A CommonJS package that tries a built-in the runtime does not have, and goes on without it.
exports.unknown = () => { try { return "returned " + typeof require("node:made-up-module"); } catch (e) { return "threw " + (e.code ?? e.message); } };
