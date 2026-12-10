// Restricts the calling process with Landlock through bun:ffi: read-only under /bench, no TCP.
import { dlopen, ptr } from "bun:ffi";
import { openSync, constants } from "node:fs";
export function restrict(tsync: boolean) {
  const lib = (args: string[]) => dlopen("libc.so.6", { syscall: { args: args as never, returns: "i64" } }).symbols.syscall as (...a: unknown[]) => bigint | number;
  const abi = Number(lib(["i64", "ptr", "u64", "u32"])(444, null, 0, 1));
  const fsAll = abi >= 5 ? 0xffff : abi >= 3 ? 0x7fff : abi >= 2 ? 0x3fff : 0x1fff;
  const attr = new BigUint64Array([BigInt(fsAll), abi >= 4 ? 3n : 0n]);
  const fd = Number(lib(["i64", "ptr", "u64", "u32"])(444, ptr(attr), 16, 0)); if (fd < 0) throw new Error("landlock_create_ruleset failed");
  const rule = new Uint8Array(12); const dv = new DataView(rule.buffer); dv.setBigUint64(0, BigInt((1 << 2) | (1 << 3)), true); dv.setInt32(8, openSync("/bench", constants.O_PATH), true);
  if (Number(lib(["i64", "i32", "i32", "ptr", "u32"])(445, fd, 1, ptr(rule), 0)) !== 0) throw new Error("landlock_add_rule failed");
  const r = Number(lib(["i64", "i32", "u32"])(446, fd, tsync ? 8 : 0)); if (r !== 0) throw new Error("landlock_restrict_self failed" + (tsync ? " (all threads)" : ""));
  console.log(`[self-restricted with Landlock ABI ${abi}${tsync ? ", all threads" : ", this thread only"}]`);
}
