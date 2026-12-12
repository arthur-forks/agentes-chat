// Which Landlock rights and scopes this kernel knows.
import { dlopen, ptr } from "bun:ffi";
const sc = (args: string[]) => dlopen("libc.so.6", { syscall: { args: args as never, returns: "i64" } }).symbols.syscall as (...a: unknown[]) => bigint | number;
console.log("kernel", require("node:os").release(), process.arch);
const abi = Number(sc(["i64", "ptr", "u64", "u32"])(444, null, 0, 1));
console.log("landlock abi", abi);
// which fs bits and scope bits does the kernel take?
for (let bit = 13; bit < 24; bit++) { const a = new BigUint64Array([1n << BigInt(bit), 0n, 0n]); const fd = Number(sc(["i64", "ptr", "u64", "u32"])(444, ptr(a), 24, 0)); console.log("fs bit", bit, fd >= 0 ? "accepted" : "refused"); }
for (let bit = 0; bit < 4; bit++) { const a = new BigUint64Array([1n, 0n, 1n << BigInt(bit)]); const fd = Number(sc(["i64", "ptr", "u64", "u32"])(444, ptr(a), 24, 0)); console.log("scope bit", bit, fd >= 0 ? "accepted" : "refused"); }
for (let bit = 0; bit < 4; bit++) { const a = new BigUint64Array([1n, 1n << BigInt(bit), 0n]); const fd = Number(sc(["i64", "ptr", "u64", "u32"])(444, ptr(a), 24, 0)); console.log("net bit", bit, fd >= 0 ? "accepted" : "refused"); }
