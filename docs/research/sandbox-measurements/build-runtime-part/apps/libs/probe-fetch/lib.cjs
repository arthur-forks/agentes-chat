// A made-up CommonJS package that asks for each fetch package the ways CommonJS packages do.
const load = { "node-fetch": () => require("node-fetch"), "node-fetch-native": () => require("node-fetch-native"), "cross-fetch": () => require("cross-fetch"), "isomorphic-fetch": () => require("isomorphic-fetch"), nf2: () => require("nf2") };
exports.ask = (name) => load[name]();
exports.polyfills = () => { require("cross-fetch/polyfill"); require("node-fetch-native/polyfill"); return typeof globalThis.fetch; };
exports.inherits = () => { const inherits = require("inherits"); function A() {} A.prototype.hi = () => "hi"; function B() {} inherits(B, A); return `${new B().hi()}, super_ ${B.super_ === A}`; };
