// Two npm packages whose names are also on Bun's list of its own built-in modules. The Workers runtime has neither.
import * as ws from "ws";
import * as undici from "undici";
import { defineApp } from "@agenteschat/app";
export default defineApp({ name: "Names", description: `ws: ${typeof (ws as { default?: unknown }).default}, undici: ${typeof undici.fetch}` });
