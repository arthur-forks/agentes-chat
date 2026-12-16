// A made-up CommonJS package, asking for Node's built-ins the way every CommonJS package does.
const { EventEmitter } = require("events");
const fs = require("node:fs");
class Bus extends EventEmitter {}
exports.heard = () => { const bus = new Bus(); let got = "nothing"; bus.on("word", (w) => (got = w)); bus.emit("word", "heard"); return got; };
exports.same = () => `require("fs") === require("node:fs"): ${require("fs") === fs}; the runtime's own module: ${fs === process.getBuiltinModule("node:fs")}; the same functions an import sees: `;
exports.fs = fs;
exports.stub = () => typeof require("node:child_process").spawn;
