// What the platform's own set would need if it did not start from the preset: the npm package `node-fetch` sent to
// the runtime's own `fetch`. The package itself runs on node:http, whose answers in the Workers runtime carry no
// `rawHeaders`, so every answer it gives has no headers.
export const fetch = Object.assign((...args: Parameters<typeof globalThis.fetch>) => globalThis.fetch(...args), { isRedirect: (code: number) => [301, 302, 303, 307, 308].includes(code) });
export const { Headers, Request, Response, AbortController } = globalThis;
export const FetchError = Error, AbortError = Error, isRedirect = fetch.isRedirect;
export default fetch;
