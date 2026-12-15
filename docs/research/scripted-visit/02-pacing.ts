// Throwaway: where a fill's two seconds go, and what the same verbs cost when the runner does not act as a person.
// Not product code.
import { boot, median, MODE, ms, now, row, section, SITE } from "./lib";

const b = await boot();
row("mode", MODE);
await b.act("open", [`${SITE}/form`]);
const time = async (what: string, command: string, args: string[], n = 5) => {
  const times: number[] = [];
  let last: any;
  for (let i = 0; i < n; i++) {
    const t0 = now();
    last = await b.act(command, args);
    times.push(now() - t0);
  }
  row(what, `${command} ${args.join(" ")}`, `median ${ms(median(times))}`, last.success ? "ok" : `refused: ${last.error}`);
};
section("1. Fill and click as the runner sends them (as a person: a pointer path, key by key)");
await time("fill, 3 characters", "fill", ["#name", "abc"]);
await time("fill, 20 characters", "fill", ["#name", "Made Up Accounting 1"]);
await time("fill, 60 characters", "fill", ["#name", "Made Up Accounting of the North and the South, Branch 12 - AB"]);
await time("click", "click", ["#agree"]);
section("2. The same through verbs the runner passes straight on (no pointer path, no gaps)");
await time("fill through find, 20 characters", "find", ["first", "#name", "fill", "Made Up Accounting 1"]);
await time("fill through find, 60 characters", "find", ["first", "#name", "fill", "Made Up Accounting of the North and the South, Branch 12 - AB"]);
await time("click through find", "find", ["first", "#agree", "click"]);
await time("check", "check", ["#agree"]);
await time("select", "select", ["#kind", "b"]);
await time("press a key", "press", ["Tab"]);
row("what the field holds after a fill through find", (await b.act("get", ["value", "#name"])).data);
await b.close();
console.log("\ndone");
process.exit(0);
