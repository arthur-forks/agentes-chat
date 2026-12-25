/**
 * The keys of a paired phone (ADR 0407 §9): its server is lost at each write that its connection makes to the app's tables,
 * made or not, and nothing of it is lost: no message, no sign-in.
 */
import { expect, setDefaultTimeout, test } from "bun:test";
import { NUMBER } from "./whatsapp-phone";
import { ADA, before, eachWithPhone, KEY, LEO, now, withThem } from "./whatsapp-phone-app";

// Bun gives a test 5 s but in the first file of a run, and one that is cut off goes on after its database is closed.
setDefaultTimeout(60_000);

const { its, call, state, until, read, texts, pairs, moves } = await eachWithPhone();

test("a server that is lost at any write to the tables loses no message and no sign-in", async () => {
  await pairs();
  await its.whatsapp.send(ADA, { conversation: "0" });
  await until(
    () => texts(),
    (all) => all.length === 1,
  );
  const own = await its.whatsapp.own();
  const said = ["0"];
  for (let nth = 1; nth <= 12; nth++) {
    for (const isMade of [false, true]) {
      const { lost } = moves({ nth, isMade });
      said.push(`${said.length}`);
      await its.whatsapp.send(ADA, { conversation: said.at(-1) }, { t: now() + said.length });
      if (nth % 4 === 0)
        await own.sendHistorySync({
          conversations: [withThem(LEO, [before(`L${said.length}`, `L${said.length}`, 5000 - said.length)])],
        });
      await Promise.race([lost, Bun.sleep(3000)]);
    }
  }
  moves();
  await until(
    async () => (await read(0)).messages.length,
    (many) => many >= said.length,
  );
  expect(await texts(0)).toEqual(said);
  await until(
    async () => its.whatsapp.held.size,
    (left) => left === 0,
  );
  await until(
    () => texts(1),
    (all) => all.length === 6,
  );
}, 170_000);

test.each([
  ["before the write is made", false],
  ["once it is made", true],
])(
  "a server that is lost at any write of the pairing itself, %s, leaves it paired in the end",
  async (_, isMade) => {
    const { whatsapp } = its;
    let cuts = 0;
    for (let nth = 1, isOver = false; !isOver; nth++) {
      await call("phone.pair", { number: NUMBER });
      const { lost } = moves({ nth, isMade });
      let isLost = false;
      void lost.then(() => {
        isLost = true;
        cuts++;
        moves();
      });
      // Somebody at the phone, who types whichever code the page shows.
      const typed = new Set<string>();
      await until(async () => {
        const { code } = (await state()) ?? {};
        if (code && !typed.has(code)) {
          typed.add(code);
          // Where the copy is lost meanwhile, the phone waits for a word that never comes.
          await Promise.race([whatsapp.type(code).catch(() => {}), Bun.sleep(1_000)]);
        }
        return (await its.h.account(KEY))?.connectedAs;
      });
      // Every write until then had its turn.
      isOver = !isLost;
      await whatsapp.send(ADA, { conversation: `${nth} ${isMade}` }, { t: now() });
      await until(
        () => texts(),
        (all) => all.at(-1) === `${nth} ${isMade}`,
      );
      expect(await state()).toMatchObject({ state: "paired", code: null });
      await call("phone.unpair");
      await until(state, (phone) => phone === null);
    }
    expect(cuts).toBeGreaterThan(10);
  },
  170_000,
);
