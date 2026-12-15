// Throwaway: does a command reach Chrome at all? Not product code.
import { boot, MODE, now, row, SITE } from "./lib";
const b = await boot();
const t0 = now();
row("mode", MODE, "user", process.env.USER ?? process.getuid?.());
row("open", await b.act("open", [`${SITE}/form`]), `${Math.round(now() - t0)} ms`);
row("title", await b.act("get", ["text", "#title"]));
row("runner info", await b.manager.info?.());
console.log(b.logs.slice(-15).join("\n"));
await b.close();
process.exit(0);
