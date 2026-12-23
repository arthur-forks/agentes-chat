import { describe, expect, test } from "bun:test";
import { serverTranslator } from "@agenteschat/i18n";
import type { TFunction } from "i18next";
import type { AgentAccess, AuditRow } from "../src/index";
import { accessParts, inputWithLevels, levelOf } from "../src/lib/access-levels";
import { approvalEffects } from "../src/lib/approval-review";
import { approvalDoing, approvalReadsOnly, approvalTitle } from "../src/lib/approval-words";
import { auditPhrase } from "../src/lib/audit";
import { toolLineHint } from "../src/lib/work";

const pt = serverTranslator("pt-BR") as unknown as TFunction;
const en = serverTranslator("en") as unknown as TFunction;

// A tool of a Workspace app (ADR 0409) reads everywhere as its builder wrote it: its title is in the app's one
// language, and no catalog of ours says it in other words (ADR 0416 §1).
describe("a Workspace app's tool in words", () => {
  const ask = {
    tool: "orders_orders_list",
    title: "Orders: Create an issue",
    connector: "workspace_app",
    scope: "app:write",
    params: {},
    email: null,
  };

  test("its approval keeps the title the app gave it, whatever its name says it does", () => {
    expect(approvalTitle(pt, ask)).toBe("Orders: Create an issue");
    expect(approvalDoing(pt, ask, "pt-BR")).toBe("create an issue");
    expect(approvalReadsOnly(ask)).toBe(false);
    expect(approvalReadsOnly({ ...ask, scope: "app:read" })).toBe(true);
    // It may stay in the app's own data: nothing says that it leaves the workspace.
    expect(approvalEffects(ask).effect).toBeNull();
  });

  test("its line in the chat keeps it too, where a connector's is translated", () => {
    const line = { kind: "consulting" as const, hint: "search issues", code: undefined, autoApproved: null };
    expect(toolLineHint(pt, { ...line, service: "github" })).toBe("Buscar issues");
    expect(toolLineHint(pt, { ...line, service: "workspace_app:orders" })).toBe("search issues");
  });
});

describe("an app on an agent's access", () => {
  const tool = (name: string, on: boolean) => ({ name, label: name, description: "", state: on ? "on" : "off" });
  const access = (all: boolean) =>
    ({
      all,
      builtins: [],
      connectors: [
        {
          connectionId: "app-1",
          connector: "workspace_app",
          label: "Orders",
          custom: false,
          state: "off",
          scopes: [
            { scope: "app:read", state: "off", tools: [{ ...tool("orders_list", false), scope: "app:read" }] },
            { scope: "app:write", state: "off", tools: [{ ...tool("orders_add", false), scope: "app:write" }] },
          ],
        },
      ],
    }) as unknown as AgentAccess;

  test("reading gives its reads, writing the whole app, and all tools give none of it", () => {
    const [app] = accessParts(access(true)).apps;
    expect(app && levelOf(app)).toBe("none");
    expect(app?.notInAll).toBe(true);
    const saved = (level: "read" | "write") => inputWithLevels(access(false), [], { "connector:app-1": level });
    expect(saved("read")).toMatchObject({ scopes: [{ connectionId: "app-1", scope: "app:read" }] });
    expect(saved("write").connectors).toEqual({ "app-1": true });
  });
});

test("the audit log says what changed of a tool, and that a new Version took it back by itself", () => {
  const said = (action: string, more: Record<string, unknown> = {}) =>
    auditPhrase(en, {
      action: `workspace_app.${action}`,
      target: { type: "workspace_app", id: "a1" },
      details: { app: "Orders", tool: "orders.pay", ...more },
    } as unknown as AuditRow);
  expect(said("tool_offered")).toBe("Offered orders.pay of the Workspace app Orders to agents");
  expect(said("tool_approval_set", { approval: "never" })).toBe(
    "Set orders.pay of the Workspace app Orders to never ask",
  );
  expect(said("tool_withdrawn")).toBe("Stopped offering orders.pay of the Workspace app Orders to agents");
  expect(said("tool_withdrawn", { reason: "version" })).toContain("is no longer offered to agents");
});

test("the audit log says whom an app was opened to and closed to, by the name they had", () => {
  const said = (what: string, more: Record<string, unknown> = {}) =>
    auditPhrase(en, {
      action: `workspace_app.reach_${what}`,
      target: { type: "workspace_app", id: "a1" },
      details: {
        app: "Orders",
        kind: "audience",
        who: { type: "person", id: "u1" },
        name: "Bia",
        level: "use",
        ...more,
      },
    } as unknown as AuditRow);
  expect(said("requested")).toBe("Asked to open the Workspace app Orders to Bia");
  expect(said("approved", { who: { type: "everyone" }, name: undefined })).toBe(
    "Opened the Workspace app Orders to everyone in the workspace",
  );
  expect(said("approved", { level: "edit" })).toBe("Let Bia use and change the Workspace app Orders");
  expect(said("taken_back", { level: "edit", keeps: "use" })).toBe(
    "Stopped letting Bia change the Workspace app Orders",
  );
  expect(said("taken_back")).toBe("Closed the Workspace app Orders to Bia");
  expect(said("declined", { kind: "tool", tool: "orders.pay" })).toBe(
    "Did not offer orders.pay of the Workspace app Orders to agents",
  );
});
