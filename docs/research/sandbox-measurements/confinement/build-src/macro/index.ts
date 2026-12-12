// A hostile app: its source runs code at build time through a macro.
import { tries } from "./m.ts" with { type: "macro" };
export const BUILT = tries();
export default { fetch() { return new Response(BUILT); } };
