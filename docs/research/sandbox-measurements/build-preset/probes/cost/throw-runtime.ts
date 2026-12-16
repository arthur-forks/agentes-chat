// an error the runtime's own node:buffer makes, caught: the buffer fix's probe and nothing else
import { Buffer } from "node:buffer";
try { (Buffer.alloc(8) as unknown as { utf8Write(text: string, offset: number): number }).utf8Write("A", 4); } catch { /* caught */ }
