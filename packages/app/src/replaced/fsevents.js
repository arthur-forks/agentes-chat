/** In place of `fsevents`, an addon for macOS that no app can run: a watch that never hears anything. */
export const watch = () => async () => {};
export const getInfo = (path) => ({ event: "unknown", path, type: "file", flags: 0, changes: {} });
export default { watch, getInfo };
