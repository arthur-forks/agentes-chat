/** My Workspace apps' places in the sidebar (ADR 0260, addendum of 2026-12-21), for the web and the phone. */
import type { WorkspaceAppEntry, WorkspaceAppPlace } from "../api/types";

export const APP_PLACES: readonly WorkspaceAppPlace[] = ["shown", "more", "hidden"];

export const appsAt = (apps: readonly WorkspaceAppEntry[], place: WorkspaceAppPlace) =>
  apps.filter((app) => app.place === place);

/** What waits on me in all of them. */
export const appsWaiting = (apps: readonly WorkspaceAppEntry[]) =>
  apps.reduce((sum, app) => sum + (app.waiting ?? 0), 0);

/** One app in another place, still where it was in the order. */
export const placeApp = (apps: readonly WorkspaceAppEntry[], id: string, place: WorkspaceAppPlace) =>
  apps.map((app) => (app.id === id ? { ...app, place } : app));

/** `id` just before or after `target`, and in its place. */
export function putApp(
  apps: readonly WorkspaceAppEntry[],
  id: string,
  target: string,
  where: "before" | "after",
): WorkspaceAppEntry[] {
  const moved = apps.find((app) => app.id === id);
  const to = apps.find((app) => app.id === target);
  if (!moved || !to || moved === to) return [...apps];
  const rest = apps.filter((app) => app !== moved);
  rest.splice(rest.indexOf(to) + (where === "after" ? 1 : 0), 0, { ...moved, place: to.place });
  return rest;
}

/** The app one up (-1) or down (+1) among those in the same place, or undefined at an end. */
export function appBeside(apps: readonly WorkspaceAppEntry[], id: string, by: -1 | 1): WorkspaceAppEntry | undefined {
  const app = apps.find((one) => one.id === id);
  if (!app) return undefined;
  const same = appsAt(apps, app.place);
  return same[same.indexOf(app) + by];
}

/** `id` past its neighbour there. The same order at an end. */
export function moveApp(apps: readonly WorkspaceAppEntry[], id: string, by: -1 | 1): WorkspaceAppEntry[] {
  const target = appBeside(apps, id, by);
  return target ? putApp(apps, id, target.id, by < 0 ? "before" : "after") : [...apps];
}

/** The apps a search finds: every word of it is in the name, whatever its case and accents. None for an empty one. */
export function appsNamed<App extends { name: string }>(apps: readonly App[], query: string): App[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return apps.filter(({ name }) => words.every((word) => plain(name).includes(word)));
}
const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
