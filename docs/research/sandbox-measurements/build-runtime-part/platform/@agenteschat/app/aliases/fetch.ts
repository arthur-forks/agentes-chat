// What the build hands out in place of `cross-fetch` and `isomorphic-fetch`: the runtime's own `fetch` and nothing else.
export const fetch = (input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init);
export const { Headers, Request, Response } = globalThis;
export default fetch;
