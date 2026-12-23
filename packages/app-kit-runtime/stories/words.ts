/** What a made-up bakery's page says: in English, right to left, and at its worst. Each scene draws all three. */
export interface Words {
  title: string;
  meta: string;
  hint: string;
  make: string;
  more: string;
  remove: string;
  save: string;
  search: string;
  section: string;
  body: string;
  example: string;
  error: string;
  name: string;
  notes: string;
  /** Four clients: a page's people. */
  people: readonly { id: string; name: string; meta: string; when: string }[];
  /** Four states, for chips, tabs and choices. */
  states: readonly { id: string; title: string; meta: string }[];
  steps: readonly { id: string; title: string; meta: string }[];
  unit: string;
}

const of = (rows: readonly [string, string, string][]) =>
  rows.map(([name, meta, when], i) => ({ id: `p${i}`, name, meta, when }));
const IDS = ["new", "baking", "ready", "late"];
const states = (rows: readonly [string, string][]) =>
  rows.map(([title, meta], i) => ({ id: IDS[i] as string, title, meta }));
const steps = (rows: readonly [string, string][]) => rows.map(([title, meta], i) => ({ id: `s${i}`, title, meta }));

export const ENGLISH: Words = {
  title: "Orders",
  meta: "12 for this week, 3 late",
  hint: "An order is late once its pickup time has passed and nobody marked it as handed over.",
  make: "New order",
  more: "Other ways",
  remove: "Delete order",
  save: "Save order",
  search: "Search orders",
  section: "This week",
  body: "Cakes need two days. Bread and pastries can be ordered until six in the evening for the next morning.",
  example: "Like +1 555 0100",
  error: "This number has too few digits.",
  name: "Client",
  notes: "Notes for the kitchen",
  people: of([
    ["Ana Souza", "Carrot cake, 20 slices", "9:00 AM"],
    ["Bruno Lima", "Sourdough, 3 loaves", "10:30 AM"],
    ["Carla Dias", "Croissants, 40", "11:15 AM"],
    ["Davi Rocha", "Birthday cake, blue icing", "4:00 PM"],
  ]),
  states: states([
    ["New", "Nobody took it yet"],
    ["Baking", "In the oven or cooling"],
    ["Ready", "Waiting on the shelf"],
    ["Late", "Its pickup time has passed"],
  ]),
  steps: steps([
    ["Ordered", "Mon 9:12"],
    ["Paid", "Mon 9:14"],
    ["Baking", "Since 7:00"],
    ["Pickup", "Wed 16:00"],
  ]),
  unit: "slices",
};

export const ARABIC: Words = {
  title: "الطلبات",
  meta: "12 طلبا هذا الأسبوع، 3 منها متأخرة",
  hint: "يصبح الطلب متأخرا إذا مضى موعد استلامه ولم يسلمه أحد.",
  make: "طلب جديد",
  more: "طرق أخرى",
  remove: "حذف الطلب",
  save: "حفظ الطلب",
  search: "البحث في الطلبات",
  section: "هذا الأسبوع",
  body: "يحتاج الكعك إلى يومين. ويمكن طلب الخبز والمعجنات حتى السادسة مساء لصباح اليوم التالي.",
  example: "مثل ‎+1 555 0100",
  error: "أرقام هذا الهاتف ناقصة.",
  name: "العميل",
  notes: "ملاحظات للمطبخ",
  people: of([
    ["ليلى الهاشمي", "كعكة الجزر، 20 قطعة", "9:00"],
    ["عمر الخطيب", "خبز، 3 أرغفة", "10:30"],
    ["سلمى حداد", "كرواسون، 40 قطعة", "11:15"],
    ["يوسف منصور", "كعكة عيد ميلاد زرقاء", "16:00"],
  ]),
  states: states([
    ["جديد", "لم يستلمه أحد بعد"],
    ["في الفرن", "يخبز أو يبرد"],
    ["جاهز", "ينتظر على الرف"],
    ["متأخر", "مضى موعد استلامه"],
  ]),
  steps: steps([
    ["الطلب", "الاثنين 9:12"],
    ["الدفع", "الاثنين 9:14"],
    ["الخبز", "منذ 7:00"],
    ["الاستلام", "الأربعاء 16:00"],
  ]),
  unit: "قطعة",
};

const ADDRESS = "aleksandra.wisniewska-kowalczyk@northwind-industries-holdings.example.com";

/** An 80-letter name, words with no spaces, one letter, other scripts, emoji, numbers in the millions. */
export const WORST: Words = {
  title: "Wedding and conference orders of Northwind Industries Holdings, Eastern Division",
  meta: "1,284,507 for this week, 99,999 late, 12,345 with no client",
  hint: "An order is late once its pickup time has passed and nobody marked it as handed over. An order with several pickups is late when any one of them is, and stays so until the last of them is handed over or called off by whoever took it.",
  make: "New order for a client who is already in the list",
  more: "Every other way to add an order",
  remove: "Delete every order of this client for good",
  save: "Save and tell the kitchen about every change",
  search: "Search every order by client, address or cake",
  section: "Donaudampfschifffahrtsgesellschaftskapitänsgeburtstagstorten",
  body: `Asked to be called only after 6 PM and never on the first Monday of the month. ${ADDRESS} https://example.com/a/long/path/with/no/breaks/at/all/anywhere/in/the/address`,
  example: "Like +1 555 0100 0199 0188, with the country and the extension when there is one",
  error: "This number has too few digits for a phone in that country: it needs at least eleven, and no letters.",
  name: "The client, or the company that pays for them",
  notes: "Everything the kitchen has to know before it starts",
  people: of([
    [
      "Aleksandra Wiśniewska-Kowalczyk de Montgomery y Fernández-Villaverde",
      ADDRESS,
      "Wednesday, December 30, 2026, 11:30 PM",
    ],
    [ADDRESS, "https://example.com/a/long/path/with/no/breaks/at/all/in/the/address", "9:00 AM"],
    ["J", "", ""],
    ["山田 花子 👩‍👩‍👧", "誕生日ケーキ、青いアイシング、二十人分", "月曜日 9:00"],
  ]),
  states: states([
    [
      "Waiting for the client to answer",
      "Nobody took it yet, or whoever took it gave it back before the kitchen opened",
    ],
    ["In the oven", "Baking or cooling"],
    ["Ready", ""],
    ["Donaudampfschifffahrtsgesellschaft", "Its pickup time has passed"],
  ]),
  steps: steps([
    ["Ordered by the client's assistant", "Monday, December 28, 2026, 9:12 AM"],
    ["Paid", "Mon"],
    ["Baking the seven layers and cooling them overnight", "Since 7:00"],
    ["Pickup", "Wednesday, December 30, 2026, 11:30 PM"],
  ]),
  unit: "slices each",
};
