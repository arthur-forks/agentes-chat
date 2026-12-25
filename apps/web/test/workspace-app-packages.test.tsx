import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { ApiError } from "@agenteschat/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { fileSaver } from "@/components/artifacts/fileSaver";
import { ADA_ID, createFakeApi, type FakeState, ORG_ID, seedState } from "./fake-api";
import { type FakeAppPackage, fakePackageLook, packageFile } from "./fakes/workspace-app-packages";
import { type FakeAppVersions, fakeAppVersions } from "./fakes/workspace-app-versions";
import { renderApp, screen, settle } from "./render";

/** An app moved as an App package (ADR 0403 §11): the dialog of three steps that imports one, and the one that exports. */

afterEach(() => cleanup());

async function open(path: string, over: Partial<FakeState>) {
  const state = seedState({
    workspaceAppList: { on: true, ask: { agentIds: [ADA_ID] }, apps: [] },
    ...over,
  });
  const { router } = await renderApp(`/org/${ORG_ID}${path}`, { api: createFakeApi(state) });
  await settle(8);
  const calls = (method: string) =>
    state.calls.filter((c) => c.method === `workspaceApps.${method}`).map((c) => c.args.slice(1));
  return { state, router, calls };
}
const press = async (name: string | RegExp, at: ReturnType<typeof within> = screen()) => {
  await act(async () => fireEvent.click(at.getByRole("button", { name })));
  await settle(8);
};
const dialog = () => within(screen().getByRole("dialog"));
const give = async (file: File) => {
  const input = dialog().getByLabelText("Escolher um arquivo", { selector: "input" });
  await act(async () => fireEvent.change(input, { target: { files: [file] } }));
  await settle(8);
};
const importing = async (appPackage: FakeAppPackage = {}) => {
  const app = await open("/apps", { appPackage });
  await press("Importar um Pacote do app");
  return app;
};
const YOURS = [{ id: "app-mine", handle: "my-clinic", name: "My clinic", version: 8 }];

describe("importing an App package", () => {
  test("what the built app declares is read before it is kept, and it arrives as a Draft", async () => {
    const { calls, router } = await importing();
    await give(packageFile());
    const said = dialog();
    expect(said.getByText("Ele diz que é Clinic inbox, Versão 7.")).toBeTruthy();
    // Any public site is marked, and an address that is named is not.
    const point = (words: string) => said.getAllByRole("listitem").find((one) => one.textContent?.includes(words));
    expect(point("Qualquer site público")?.textContent).toContain("Alcança qualquer lugar");
    expect(point("api.example.com")?.textContent).not.toContain("Alcança qualquer lugar");
    expect(said.getByText("Com 3 pacotes npm")).toBeTruthy();
    expect(point("zod")?.textContent).toBe("zod 4.1.5");
    expect(calls("importPackage")).toEqual([]);
    await press("Avançar", said);
    expect(dialog().getByText(/^Ele chega como um Rascunho que só você usa/)).toBeTruthy();
    fireEvent.change(dialog().getByLabelText("Nome em endereços e ferramentas"), { target: { value: "clinic" } });
    await press("Importar", dialog());
    expect(calls("importPackage")).toEqual([["clinic-inbox-v7.zip", { handle: "clinic" }]]);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/app-versions/clinic/1`);
  });

  test("one that says it is another app is read by the name that was built", async () => {
    await importing({ look: fakePackageLook({ says: { name: "Invoices", version: 7 } }) });
    await give(packageFile());
    expect(dialog().getByText("Ele diz que é Invoices, Versão 7.")).toBeTruthy();
    expect(dialog().getByText("Nome: Clinic inbox")).toBeTruthy();
  });

  test("its source is read in the dialog, and the way back is what it declares", async () => {
    await importing();
    await give(packageFile());
    await press("Ler o código dele", dialog());
    await press("reply.ts", dialog());
    expect(dialog().getByText("export const reply = 1;")).toBeTruthy();
    await press("Voltar", dialog());
    await press("Voltar", dialog());
    expect(dialog().getByText("Com 3 pacotes npm")).toBeTruthy();
  });

  test("of an app of mine, I choose between its next Version and a separate copy, which is what is chosen", async () => {
    const { calls } = await importing({ look: fakePackageLook({ yours: YOURS }) });
    await give(packageFile());
    await press("Avançar", dialog());
    const copy = dialog().getByRole("radio", { name: /Uma cópia separada/ });
    expect(copy.getAttribute("aria-checked")).toBe("true");
    await act(async () => fireEvent.click(dialog().getByRole("radio", { name: /Uma nova Versão de My clinic/ })));
    expect(dialog().getByText(/^O que ele pede além do que My clinic já tem/)).toBeTruthy();
    expect(dialog().queryByLabelText("Nome em endereços e ferramentas")).toBeNull();
    await press("Importar", dialog());
    expect(calls("importPackage")).toEqual([["clinic-inbox-v7.zip", { into: "app-mine" }]]);
  });

  test("with no room for another app, only the next Version is left, or nothing", async () => {
    const refusal = { code: "workspace_app.drafts_limit", message: "Too many", params: { max: 5 } };
    const copy = { handle: "clinic-inbox", refusal };
    const { state } = await importing({ look: fakePackageLook({ yours: YOURS, copy }) });
    await give(packageFile());
    await press("Avançar", dialog());
    expect((dialog().getByRole("radio", { name: /Uma cópia separada/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(
      dialog()
        .getByRole("radio", { name: /My clinic/ })
        .getAttribute("aria-checked"),
    ).toBe("true");
    state.appPackage = { look: fakePackageLook({ copy }) };
    await press("Voltar", dialog());
    await give(packageFile());
    await press("Avançar", dialog());
    expect(dialog().getByRole("alert").textContent).toContain("5 Rascunhos");
    expect((dialog().getByRole("button", { name: "Importar" }) as HTMLButtonElement).disabled).toBe(true);
  });

  test("a file that isn't one, one too large and one that doesn't build each say why, and another can be chosen", async () => {
    const { state, calls } = await importing({ look: new ApiError(400, "workspace_app.package_not_one", "No") });
    await give(packageFile("photos.zip"));
    expect(dialog().getByRole("alert").textContent).toContain("Este arquivo não é um Pacote do app.");
    await give(packageFile("huge.zip", 24 * 1024 * 1024 + 1));
    expect(dialog().getByRole("alert").textContent).toContain("mais do que um app pode ter");
    expect(calls("lookAtPackage")).toHaveLength(1);
    state.appPackage = {
      look: { ok: false, problems: [{ kind: "types", text: "Type error", file: "index.ts", line: 4 }] },
    };
    await give(packageFile());
    expect(dialog().getByText("index.ts:4: Type error")).toBeTruthy();
    state.appPackage = {};
    await give(packageFile());
    expect(dialog().getByText("Com 3 pacotes npm")).toBeTruthy();
  });

  test("a refusal as it is kept stays in the last step, with what I typed", async () => {
    const kept = new ApiError(500, "workspace_app.handle_taken", "Taken", { handle: "clinic-inbox" });
    const { state, calls } = await importing({ kept });
    await give(packageFile());
    await press("Avançar", dialog());
    await press("Importar", dialog());
    expect(dialog().getByRole("alert").textContent).toContain("clinic-inbox já está em uso neste workspace");
    state.appPackage = {};
    await press("Importar", dialog());
    expect(calls("importPackage")).toHaveLength(2);
    expect(screen().queryByRole("dialog")).toBeNull();
  });

  test("leaving stops the build", async () => {
    const { calls } = await importing({ wait: new Promise(() => {}) });
    await give(packageFile());
    expect(dialog().getByRole("status").textContent).toContain("Construindo");
    await press("Cancelar", dialog());
    expect(screen().queryByRole("dialog")).toBeNull();
    expect(calls("packageStopped")).toHaveLength(1);
  });

  test("the button is only for who may have an app of their own", async () => {
    await open("/apps", { workspaceAppList: { on: true, ask: null, apps: [] } });
    expect(screen().queryByRole("button", { name: "Importar um Pacote do app" })).toBeNull();
  });
});

describe("exporting one", () => {
  const exporting = async (path: string, app: Partial<FakeAppVersions> = {}) => {
    const saved = spyOn(fileSaver, "save").mockImplementation(() => {});
    const opened = await open(path, { appVersions: [fakeAppVersions(app)] });
    return { ...opened, saved };
  };

  test("the list starts on the live Version, a Version's page on that one, and both download it", async () => {
    const { calls, saved } = await exporting("/app-versions/orders");
    await press("Exportar um Pacote do app");
    expect(dialog().getByRole("combobox").textContent).toContain("Versão 7, a que está no ar");
    expect(dialog().getByText("As contas dele e todos os segredos")).toBeTruthy();
    await press("Baixar", dialog());
    expect(calls("exportPackage")).toEqual([["app-orders", 7]]);
    expect(saved).toHaveBeenCalledWith("/package/app-orders/7", "orders-v7.zip");
    expect(screen().queryByRole("dialog")).toBeNull();
    cleanup();
    const page = await exporting("/app-versions/orders/8");
    await press("Exportar um Pacote do app");
    await press("Baixar", dialog());
    expect(page.calls("exportPackage")).toEqual([["app-orders", 8]]);
    saved.mockRestore();
  });

  test("a Version older than the first page of them can be chosen", async () => {
    const seen = fakeAppVersions();
    const [one] = seen.versions;
    if (!one) throw new Error("no Version");
    const versions = Array.from({ length: 35 }, (_, i) => ({ ...one, number: 35 - i }));
    await exporting("/app-versions/orders", { versions });
    await press("Exportar um Pacote do app");
    expect(dialog().getByRole("combobox").textContent).toContain("Versão 7, a que está no ar");
    await press("Mostrar Versões mais antigas", dialog());
    await act(async () => fireEvent.click(dialog().getByRole("combobox")));
    expect(screen().getByRole("option", { name: "Versão 2" })).toBeTruthy();
  });

  test("whoever may only have the app changed is offered no export", async () => {
    await exporting("/app-versions/orders", { manages: false });
    expect(screen().queryByRole("button", { name: "Exportar um Pacote do app" })).toBeNull();
  });
});
