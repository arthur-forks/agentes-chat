// A made-up CommonJS package: a built-in and an npm package, both asked for with require().
const os = require("os");
exports.eol = () => JSON.stringify(os.EOL);
exports.inherits = () => { const inherits = require("inherits"); function A() {} function B() {} inherits(B, A); return String(new B() instanceof A); };
