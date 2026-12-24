import { expect, test } from "bun:test";
import { fakeExecution, fakeStep } from "../../../web/test/fakes/workspace-app-executions";
import { fakeListener } from "../../../web/test/fakes/workspace-app-listeners";
import { fakeClosedSocket, fakeSocket } from "../../../web/test/fakes/workspace-app-sockets";
import { fakeAppAccess, fakeAppTools } from "../../../web/test/fakes/workspace-apps";
import { seedState, show, words } from "../render";

const { AppListenerScreen } = await import("../../src/features/workspace-apps/AppListener");
const { AppManageTabScreen } = await import("../../src/features/workspace-apps/AppManage");
const { AppStepScreen } = await import("../../src/features/workspace-apps/AppExecution");

/* The connections an app's code opened to outside services (ADR 0408 §10), as on the web. */

const state = () =>
  seedState({
    appTools: [fakeAppTools()],
    appAccesses: [
      fakeAppAccess({
        runs: [fakeListener("l1")],
        sockets: [
          fakeSocket("c1", { listener: "l1", host: "listener.example.com" }),
          fakeClosedSocket("c2", { reason: "too_slow", code: 1013 }, { step: "s1", host: "step.example.com" }),
        ],
      }),
    ],
    appActivity: { executions: [fakeExecution("e1", { steps: [fakeStep("listen", { id: "s1" })] })] },
  });

test("among what an app does are the open ones, and why each of the others closed", async () => {
  await show(<AppManageTabScreen app="orders" tab="activity" />, { state: state() });
  expect(words()).toMatch(/Open connections.*listener\.example\.com.*Opened by whatsapp.*312 messages received/s);
  expect(words()).toMatch(/Closed connections.*step\.example\.com.*One side took too long to read its messages/s);
});

test("a Listener's screen and a Step's show their own alone", async () => {
  await show(<AppListenerScreen app="orders" id="l1" />, { state: state() });
  expect(words()).toContain("listener.example.com");
  expect(words()).not.toContain("step.example.com");
  await show(<AppStepScreen app="orders" execution="e1" id="s1" />, { state: state() });
  expect(words()).toContain("step.example.com");
  expect(words()).not.toContain("listener.example.com");
});
