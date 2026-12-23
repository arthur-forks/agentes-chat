/**
 * The core as a frame carries it: one script that leaves everything on one global, taught and promised to nobody. The
 * page's own script and the three pieces, built apart, take their imports from it (`scripts/build.ts`).
 */
import * as react from "react";
import * as jsx from "react/jsx-runtime";
import * as kit from "../index";
import { mount } from "../mount";
import * as inner from "./inner";

export interface FrameKit {
  /** By the name a page imports: `react`, `@agenteschat/app-kit`, and each piece once its script ran. */
  modules: Record<string, object>;
  /** What the pieces share with the core, so a context is one and nothing is carried twice. */
  inner: typeof inner;
  mount: typeof mount;
}

declare global {
  var agentesKit: FrameKit;
}

globalThis.agentesKit = {
  modules: { react, "react/jsx-runtime": jsx, "@agenteschat/app-kit": kit },
  inner,
  mount,
};
