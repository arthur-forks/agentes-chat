import { lazyDialog } from "@/lib/lazy-dialog";

/* The dialogs a card in the chat opens: their code isn't part of what the workspace starts with. */
export const ConnectAccount = lazyDialog(() => import("./ConnectAccount").then((m) => m.ConnectAccount));
export const GoLive = lazyDialog(() => import("./versions/GoLive").then((m) => m.GoLive));

/* An app moved as an App package (ADR 0403 §11). */
export const ImportPackage = lazyDialog(() => import("./packages/ImportPackage").then((m) => m.ImportPackage));
export const ExportPackage = lazyDialog(() => import("./packages/ExportPackage").then((m) => m.ExportPackage));

/* A file of an app's, opened from its page: its players and its zoom come with the first one. */
export const AppFileView = lazyDialog(() => import("./AppFileView").then((m) => m.AppFileView));
