/** Imports nothing: what loads before everything else asks it too. */
let appsOn = () => false;
/**
 * Whether this server runs Workspace apps (it has an App sandbox, and a database that can keep their data): set when it
 * starts, and asked each time. Where it doesn't, their scope gives no tool, so no agent asks for it and nobody is
 * offered it (`offeredScopes`).
 */
export const setAppsOn = (on: boolean | (() => boolean)) => {
  appsOn = typeof on === "function" ? on : () => on;
};
export const areAppsOn = () => appsOn();
