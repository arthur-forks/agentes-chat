import type { PeopleUsage } from "@agenteschat/client";
import { ADA_ID, ADMIN_ROLE_ID, ATLAS_ID, ENG_ID, type FakeState } from "../fake-api";

type Person = PeopleUsage["people"][number];

const HOUR = 3_600_000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString();

const person = (userId: string, name: string, over: Partial<Person>): Person => ({
  userId,
  name,
  image: null,
  owner: false,
  roleIds: [],
  runs: 0,
  costUsd: over.monthUsd ?? 0,
  estimated: false,
  agents: [],
  monthUsd: 0,
  limitUsd: null,
  limitFrom: "default",
  limitRoleId: null,
  raiseToUsd: null,
  percent: null,
  state: "none",
  requested: false,
  reachedAt: null,
  caresFor: [],
  created: 0,
  lastActiveAt: null,
  now: null,
  ...over,
});

/**
 * Uso › Pessoas with the values that break a table: a 90-letter name, one with no spaces, one letter, amounts in the
 * millions, a limit reached and one near, someone who never used an agent. And the month of the one at their limit.
 */
export function manyPeople(state: FakeState) {
  state.peopleUsage = {
    month: ago(0).slice(0, 7),
    since: ago(24 * 13),
    until: ago(0),
    totalUsd: 12_346_005.93,
    plansOnly: false,
    limitsOn: true,
    live: [],
    people: [
      person("u-joao", "João", {
        roleIds: [ADMIN_ROLE_ID],
        runs: 64,
        monthUsd: 30,
        limitUsd: 30,
        percent: 100,
        state: "at",
        agents: [{ agentId: ATLAS_ID, share: 100 }],
        caresFor: [ADA_ID, ATLAS_ID],
        created: 2,
        lastActiveAt: ago(0),
        now: { agentId: ATLAS_ID, place: { kind: "private" }, title: null, startedAt: ago(0) },
      }),
      person("u-walter", "Walter", {
        owner: true,
        runs: 1284,
        estimated: true,
        monthUsd: 12_345_678.9,
        agents: [
          { agentId: ADA_ID, share: 80 },
          { agentId: ATLAS_ID, share: 20 },
        ],
        created: 12,
        lastActiveAt: ago(3),
      }),
      person(
        "u-aleksandra",
        "Aleksandra Wiśniewska-Kowalczyk de Montgomery y Fernández-Villaverde, Northwind Industries",
        {
          runs: 12,
          monthUsd: 25.43,
          limitUsd: 30,
          percent: 85,
          state: "near",
          agents: [{ agentId: ADA_ID, share: 100 }],
          lastActiveAt: ago(26),
          now: {
            agentId: ADA_ID,
            place: { kind: "channel", channelId: ENG_ID, channelName: "customer-success-enterprise-emea" },
            title: null,
            startedAt: ago(0),
          },
        },
      ),
      person("u-bart", "bartholomew.fitzgerald@northwind-industries-holdings.example.com", {
        runs: 1,
        monthUsd: 0.04,
        limitUsd: 30,
        percent: 0,
        state: "ok",
        agents: [{ agentId: ATLAS_ID, share: 100 }],
        lastActiveAt: ago(24 * 9),
      }),
      person("u-j", "J", { runs: 0 }),
      person("u-minh", "Nguyễn Thị Minh Khai", {
        runs: 311,
        monthUsd: 271.56,
        agents: [{ agentId: ADA_ID, share: 100 }],
        lastActiveAt: ago(1),
      }),
    ],
  };
  const day = (hours: number) => ago(hours).slice(0, 10);
  state.personUsage = {
    "u-joao": {
      userId: "u-joao",
      name: "João",
      image: null,
      roleIds: [ADMIN_ROLE_ID],
      owner: false,
      money: true,
      estimated: false,
      renewsAt: ago(-24 * 9),
      since: ago(24 * 13),
      until: ago(0),
      limit: {
        percent: 100,
        state: "at",
        requested: true,
        reachedAt: ago(2),
        monthUsd: 30,
        limitUsd: 30,
        limitFrom: "default",
        limitRoleId: null,
        raiseToUsd: 45,
      },
      total: 30,
      days: [
        { date: day(48), agents: { [ATLAS_ID]: 12 } },
        { date: day(24), agents: { [ATLAS_ID]: 18 } },
      ],
      agents: [{ agentId: ATLAS_ID, runs: 64, amount: 30 }],
      recent: [{ kind: "private", agentId: ATLAS_ID, runs: 6, amount: 1.1, lastAt: ago(2) }],
      created: [],
    },
  };
  return state;
}
