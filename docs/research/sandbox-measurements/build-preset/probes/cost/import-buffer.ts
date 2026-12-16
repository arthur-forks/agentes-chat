// the import alone
import { Buffer } from "node:buffer";
(globalThis as Record<string, unknown>).__kept = Buffer.alloc;
